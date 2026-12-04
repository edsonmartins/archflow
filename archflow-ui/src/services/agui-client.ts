/**
 * Minimal AG-UI client (ADR-0003 / design-0006): POSTs a RunAgentInput to the
 * archflow AG-UI endpoint and parses the SSE event stream into typed AG-UI events.
 *
 * Uses fetch + ReadableStream (not EventSource) because AG-UI runs are started
 * with a POST body and need an auth header. This is the reusable seam a CopilotKit
 * integration would sit on top of later.
 */

import i18n from 'i18next'
import { ApiError, authFetch, executionApi } from './api'
import { mensagemDoCorpoDeErro } from '../lib/errorMessage'

export interface AgUiEvent {
    type: string
    [key: string]: unknown
}

export interface AgUiRunInput {
    messages?: { role: string; content: string }[]
    state?: Record<string, unknown>
}

/**
 * Desfecho do Parar:
 * - `stopped`: o servidor aceitou o cancelamento;
 * - `finished`: o run já tinha terminado (RUN_FINISHED ou RUN_ERROR) quando o cancelamento ia sair — nada foi
 *   cancelado. Era `stopped`, e a tela dizia "A execução foi cancelada" de uma execução COMPLETED (RCHFLW-279): com a
 *   rede lenta o Parar vem antes do RUN_STARTED, o RUN_FINISHED chega junto dele durante a espera pelo id e, como a
 *   tela já saiu do "executando", ele não é repassado — quem chamou precisa dizer que a execução já tinha terminado.
 *   Também quando o cancelamento saiu, mas o servidor devolveu o registro já COMPLETED ou FAILED;
 * - `byDisconnect`: o servidor recusou por permissão (403). Executar pede `workflow:execute`, mas o
 *   `POST /api/executions/{id}/cancel` pede `execution:manage`, que só o ADMIN tem — DESIGNER e
 *   EXECUTOR caem aqui a cada Parar. A execução para mesmo assim: o stream já foi fechado e o
 *   servidor cancela ao notar a desconexão (no próximo batimento do AgUiController ou evento), só
 *   que mais tarde. Dizer "pode continuar rodando" seria alarme falso e esconderia a causa real;
 * - `failed`: o servidor recusou por outro motivo ou não respondeu — a execução pode continuar
 *   rodando, e quem chamou precisa dizer isso ao usuário;
 * - `unconfirmed`: o Parar veio antes do RUN_STARTED e o id da execução não chegou a tempo (QA8 ED-06). Só fechar
 *   a conexão não garante nada — com a rede lenta a execução seguiu até o fim e a tela dizia "cancelada".
 */
export type StopOutcome = 'stopped' | 'finished' | 'byDisconnect' | 'failed' | 'unconfirmed'

/**
 * Para o run: fecha o stream e, se o RUN_STARTED já trouxe o id da execução e o run ainda não
 * terminou, cancela no servidor (POST /api/executions/{id}/cancel). Ver {@link StopOutcome}.
 */
export type StopAgUiRun = () => Promise<StopOutcome>

/**
 * Runs a workflow over AG-UI, invoking `onEvent` for each event. Returns a
 * function that stops the run (see {@link StopAgUiRun}).
 */
/** Quanto o Parar espera pelo id da execução quando foi clicado antes do RUN_STARTED. */
export const STOP_WAIT_FOR_ID_MS = 10_000

export function runAgUiWorkflow(
    workflowId: string,
    input: AgUiRunInput,
    onEvent: (event: AgUiEvent) => void,
): StopAgUiRun {
    const controller = new AbortController()
    // Fechar o fetch só avisa o servidor quando ele tenta escrever — e um passo longo (LLM) não
    // escreve nada até terminar: o passo ia até o fim e a execução ficava COMPLETED (RCHFLW-54).
    // Por isso o Parar também cancela pelo id que o RUN_STARTED trouxe.
    let runId: string | null = null
    let terminado = false
    // Parar pedido: os eventos seguintes não chegam mais à tela (que já saiu do "executando"); o stream só segue
    // aberto para o RUN_STARTED trazer o id que o cancelamento precisa.
    let parando = false
    let avisarId: (() => void) | null = null
    const dispatch = (event: AgUiEvent) => {
        if (event.type === 'RUN_STARTED' && typeof event.runId === 'string') {
            runId = event.runId
            avisarId?.()
        }
        if (event.type === 'RUN_FINISHED' || event.type === 'RUN_ERROR') {
            terminado = true
            avisarId?.()
        }
        if (!parando) onEvent(event)
    }

    void (async () => {
        // authFetch, não fetch cru: além do Authorization (com refresh), ele manda o
        // X-Impersonate-Tenant ativo. Sem isso, o superadmin personificando o tenant B rodava
        // pelo editor como o próprio tenant, e a aprovação do fluxo ia para a fila errada —
        // enquanto o mesmo fluxo rodado pela lista caía no tenant B (RCHFLW-13).
        const response = await authFetch(`/ag-ui/workflows/${encodeURIComponent(workflowId)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input),
            signal: controller.signal,
        })
        // HTTP-level failures (401/500/...) never produce SSE frames — emit a
        // synthetic RUN_ERROR so callers can leave their "executing" state.
        if (!response.ok) {
            const corpo = await response.text().catch(() => '')
            dispatch({ type: 'RUN_ERROR', message: runHttpErrorMessage(response.status, corpo) })
            return
        }
        if (!response.body) {
            dispatch({ type: 'RUN_ERROR', message: i18n.t('editor.notif.runHttpEmpty') })
            return
        }

        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''

        for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            // A Stop click aborts mid-read; don't dispatch buffered frames (e.g. a
            // late RUN_STARTED) afterwards, or the UI flips back to "executing".
            if (controller.signal.aborted) break
            buffer += decoder.decode(value, { stream: true })

            // SSE frames are separated by a blank line.
            const frames = buffer.split('\n\n')
            buffer = frames.pop() ?? ''
            for (const frame of frames) {
                const dataLine = frame.split('\n').find((l) => l.startsWith('data:'))
                if (!dataLine) continue
                const payload = dataLine.slice(5).trim()
                if (!payload) continue
                try {
                    dispatch(JSON.parse(payload) as AgUiEvent)
                } catch {
                    // ignore malformed frame
                }
            }
        }
    })().catch((err: unknown) => {
        // A user-initiated abort is not an error; anything else must reach the
        // caller as RUN_ERROR or the UI stays stuck in its executing state.
        if (controller.signal.aborted) return
        dispatch({
            type: 'RUN_ERROR',
            message: err instanceof Error ? err.message : String(err),
        })
    })

    return async () => {
        parando = true
        if (!runId && !terminado) {
            // Parar antes do RUN_STARTED (QA8 ED-06): espera o id um pouco, com o stream aberto, para cancelar pelo
            // id. Fechar já e dizer "cancelada" deixava a execução rodar até o fim (custo de LLM incluído).
            await new Promise<void>((resolve) => {
                avisarId = resolve
                setTimeout(resolve, STOP_WAIT_FOR_ID_MS)
            })
        }
        controller.abort()
        if (terminado) return 'finished'
        if (!runId) return 'unconfirmed'
        const id = runId
        terminado = true
        try {
            const registro = await executionApi.cancel(id)
            // O cancelar é idempotente: para uma execução que já terminou, o servidor responde 200 com o registro como
            // está (RCHFLW-279). O id pode chegar sozinho, o cancelamento sair e a execução já estar COMPLETED (ou
            // FAILED) — aí nada foi cancelado. Outro status, ou nenhum, segue como antes.
            const status = typeof registro?.status === 'string' ? registro.status.toUpperCase() : ''
            return status === 'COMPLETED' || status === 'FAILED' ? 'finished' : 'stopped'
        } catch (e) {
            return e instanceof ApiError && e.status === 403 ? 'byDisconnect' : 'failed'
        }
    }
}

/**
 * A frase de uma recusa HTTP ao iniciar o run (QA8): o toast mostrava "HTTP 403 Forbidden" cru e em inglês. 403, 404
 * e 5xx têm frase própria; nos outros vale a frase do servidor, ou o código quando não há nenhuma.
 */
export function runHttpErrorMessage(status: number, body: string): string {
    if (status === 403) return i18n.t('editor.notif.runHttpForbidden')
    if (status === 404) return i18n.t('editor.notif.runHttpNotFound')
    if (status >= 500) return i18n.t('editor.notif.runHttpServer', { status })
    return mensagemDoCorpoDeErro(body, '') || i18n.t('editor.notif.runHttpOther', { status })
}
