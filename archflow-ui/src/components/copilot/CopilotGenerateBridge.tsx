import { useEffect, useRef } from 'react'
import { useAgent, useCopilotKit } from '@copilotkit/react-core/v2'
import { notifications } from '@mantine/notifications'
import { EDITOR_PERSISTENT_NOTIFICATION_POSITION } from '../../lib/editorNotifications'
import { isNetworkError } from '../../lib/networkError'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useFlowStore } from '../FlowCanvas/store/useFlowStore'
import { hasRunBlockers, runBlockers, runBlockersMessage } from '../FlowCanvas/runReadiness'
import { disconnectedNodes } from '../FlowCanvas/connectivity'
import { isAnnotationStep } from '../FlowCanvas/constants'
import { KNOWLEDGE_NODE_TYPES, knowledgeBaseOf } from '../FlowCanvas/dataNodeKeys'
import { knowledgeApi } from '../../services/knowledge-api'
import { failedDecisionMissesHuman, switchCasesWithoutEdge } from './humanPath'
import { isCopilotGenerationAbandoned, startCopilotGeneration } from './generationScope'

export const COPILOT_GENERATE_EVENT = 'archflow:copilot-generate'

/**
 * Agente do "Gerar com IA", separado do agente do chat lateral ({@code archflow}). Mesmo endpoint, mesmas
 * ferramentas e o mesmo contexto da tela, mas uma conversa própria, zerada a cada geração (RCHFLW-95).
 *
 * <p>Antes o pedido entrava na conversa global do copiloto: com o histórico de outro fluxo, o modelo tentava
 * ligar ids de nós que não existiam mais, chamava createFlow e montava tudo num fluxo NOVO, deixando vazio o
 * que o usuário tinha aberto. Zerar a conversa global (o chat lateral) apagaria o que o usuário conversou;
 * uma conversa por geração não toca nela.</p>
 */
export const COPILOT_GENERATE_AGENT_ID = 'archflow-generate'

/**
 * Ferramenta com que o agente do "Gerar com IA" registra uma lacuna (RCHFLW-153): uma capacidade que o usuário pediu
 * e que nenhum tipo de nó faz (enviar e-mail, registrar num CRM). É o par, no copiloto, das {@code lacunas} do
 * nl-to-flow (AssistServiceImpl, NlToFlowResponse): o passo que falta é registrado, e não imitado por um llm-chat.
 * A ponte lista cada lacuna registrada no aviso do fim da geração ({@link lacunasDaGeracao}).
 */
export const REPORT_GAP_TOOL = 'reportGap'

/**
 * Prefixo do id do toast "O copilot está montando seu fluxo". Quem dispara a geração (editor) mostra
 * o toast com um id derivado deste e o entrega em {@link requestCopilotGeneration}, para que a ponte
 * consiga fechá-lo quando a execução falha — senão o aviso de "montando" fica na tela ao lado do
 * erro, contradizendo-o.
 *
 * <p>Um id novo por geração, e não um fixo: reaproveitar o mesmo id exigiria `hide` + `show` no
 * mesmo tick, que o React junta num render só — o container do Mantine com aquela key não
 * desmonta e o toast novo herda o timer de autoClose do anterior.</p>
 */
export const COPILOT_GENERATE_NOTIFICATION_ID = 'archflow-copilot-generate'

/** Id do toast de "montando" de uma geração; único por chamada (ver o prefixo acima). */
export function newCopilotGenerateNotificationId(): string {
    return `${COPILOT_GENERATE_NOTIFICATION_ID}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

/**
 * O aviso do desfecho da última geração (os laranja não fecham sozinhos). Fica no canto de cima, em cima do botão
 * "Gerar com IA": quem quer responder à pergunta do modelo tinha de fechá-lo à mão antes (RCHFLW-230). Um id por
 * desfecho, pelo motivo do prefixo acima; o editor o fecha ao abrir o "Gerar com IA" de novo e ao sair.
 */
let lastOutcomeId: string | null = null

function showGenerationOutcome(options: Omit<Parameters<typeof notifications.show>[0], 'id'>): void {
    hideGenerationOutcome()
    lastOutcomeId = `${newCopilotGenerateNotificationId()}-outcome`
    // Os que não fecham sozinhos saem do canto do cabeçalho, onde cobriam o "Gerar com IA" (RCHFLW-230).
    notifications.show({
        ...options,
        id: lastOutcomeId,
        ...(options.autoClose === false ? { position: EDITOR_PERSISTENT_NOTIFICATION_POSITION } : {}),
    })
}

export function hideGenerationOutcome(): void {
    if (!lastOutcomeId) return
    notifications.hide(lastOutcomeId)
    lastOutcomeId = null
}

/**
 * Códigos do CopilotKit (`CopilotKitCoreErrorCode`) que significam "a execução do agente falhou".
 * Ficam de fora os de conexão/transcrição/ferramenta: `agent_connect_failed`, por exemplo, pode
 * disparar ao montar o layout e viraria um toast em toda página.
 */
const RUN_ERROR_CODES = new Set([
    'agent_run_failed',
    'agent_run_failed_event',
    'agent_run_error_event',
    'agent_thread_locked',
])

/**
 * O erro é só o reflexo de um "Parar" pedido pelo usuário? O stop do chat chama `agent.abortRun`, que
 * aborta o fetch do HttpAgent; o @ag-ui/client converte esse AbortError num RUN_ERROR falso (code
 * `abort`, rawEvent = o AbortError) e o CopilotKit o repassa como `agent_run_error_event` — sem este
 * filtro, um cancelamento pedido viraria toast de falha. Mesmos critérios que o `connectAgent` do
 * CopilotKit usa para ignorar abortos.
 */
export function isCopilotAbort(error: unknown, context?: Record<string, unknown>): boolean {
    if (context?.runtimeErrorCode === 'abort') return true
    if (!(error instanceof Error)) return false
    return (
        error.name === 'AbortError' ||
        (error as { code?: unknown }).code === 'abort' ||
        error.message === 'Fetch is aborted' ||
        error.message === 'signal is aborted without reason'
    )
}

/** A mensagem do backend fala de chave de API (ex.: "API key is required for OpenAI")? */
const API_KEY_HINT = /api[\s_-]?key|chave/i

type Translate = (key: string) => string

/**
 * Monta título e mensagem do toast de erro de uma execução do copilot. Separado do componente
 * para ser testável sem o runtime do CopilotKit.
 *
 * <p>A mensagem do erro é concatenada em código, não interpolada pelo i18next: ela vem do
 * servidor e não deve passar pelo escape/formatação de tradução.</p>
 */
export function describeCopilotRunError(
    error: unknown,
    generating: boolean,
    t: Translate,
): { title: string; message: string } {
    const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
    // Sem rede (QA8 CP-06). O fetch do copiloto é o authFetch, que já troca a falha por um NetworkError com a frase
    // genérica "O servidor não respondeu" (RCHFLW-241): a regex da frase crua do navegador nunca casava com ele, e o
    // toast saía com essa frase (RCHFLW-285). Reconhecido pela marca, não pelo texto, que muda com o idioma. A regex
    // fica para o que não passa pelo authFetch, como a conexão que cai no meio da leitura da resposta.
    const offline = isNetworkError(error)
        || /^(Failed to fetch|NetworkError|Load failed|network error)/i.test(raw.trim())
    const detail = offline ? t('copilot.errors.network') : raw.trim() || t('copilot.errors.unknown')
    const message = API_KEY_HINT.test(detail) ? `${detail} — ${t('copilot.errors.apiKeyHint')}` : detail
    return {
        title: t(generating ? 'copilot.errors.generateFailed' : 'copilot.errors.runFailed'),
        message,
    }
}

/**
 * Fire-and-forget entry point for "build with AI": any component can ask
 * the app-wide copilot to run a prompt without opening the chat sidebar.
 * The agent's frontend tools (createFlow / addNode / connectNodes / configureNode / removeNode /
 * removeEdge) act on the canvas, so the user watches the flow being assembled in place.
 */
export function requestCopilotGeneration(prompt: string, notificationId?: string) {
    window.dispatchEvent(new CustomEvent(COPILOT_GENERATE_EVENT, { detail: { prompt, notificationId } }))
}

/**
 * Bridges the DOM event above into the CopilotKit runtime. Must be mounted
 * inside the CopilotKitProvider (next to CopilotAppOperator) so it can reach
 * the shared agent and the tool-execution pipeline (copilotkit.runAgent runs
 * the same loop the chat input uses, including frontend-tool handling).
 *
 * <p>Também é quem mostra ao usuário as falhas de execução do agente. O `runAgent` do CopilotKit
 * não rejeita: um RUN_ERROR do backend (ex.: sem chave de LLM) só chega aos assinantes `onError`
 * do core — sem um, o CopilotKit apenas loga no console, o toast de "montando" fica na tela e o
 * chat não mostra resposta nenhuma. Vale também para execuções disparadas pelo chat lateral.</p>
 */
export default function CopilotGenerateBridge() {
    const { agent } = useAgent({ agentId: COPILOT_GENERATE_AGENT_ID })
    const { copilotkit } = useCopilotKit()
    const { t } = useTranslation()
    // A execução em andamento veio do "Gerar com IA" (e não do chat)? Define o título do erro.
    const generatingRef = useRef(false)
    // Id do toast de "montando" da geração em andamento, para fechá-lo se ela falhar.
    const notificationIdRef = useRef<string | undefined>(undefined)
    // Um mesmo RUN_ERROR costuma chegar duas vezes (evento + falha da execução): um toast por execução.
    const reportedRef = useRef(false)
    // A geração em andamento foi parada pelo usuário: termina sem erro, mas também sem aviso de "montado".
    const abortedRef = useRef(false)
    const tRef = useRef<Translate>(t)
    tRef.current = t

    useEffect(() => {
        const report = (error: unknown) => {
            if (reportedRef.current) return
            reportedRef.current = true
            const generating = generatingRef.current
            if (generating && notificationIdRef.current) notifications.hide(notificationIdRef.current)
            notifications.show({
                color: 'red',
                autoClose: 10000,
                ...describeCopilotRunError(error, generating, tRef.current),
            })
        }

        const { unsubscribe } = copilotkit.subscribe({
            // Disparado pelas execuções de topo do runAgent (as de acompanhamento, após uma
            // ferramenta do front, continuam a mesma execução e não zeram o "já avisei") e também
            // pelo connectAgent, que só reconecta a uma execução — zerar ali é inofensivo.
            onAgentRunStarted: () => {
                reportedRef.current = false
            },
            onError: ({ code, error, context }) => {
                if (isCopilotAbort(error, context)) {
                    abortedRef.current = true
                    return
                }
                if (!RUN_ERROR_CODES.has(code)) return
                report(error)
            },
        })

        const onGenerate = (e: Event) => {
            const detail = (e as CustomEvent<{ prompt?: string; notificationId?: string }>).detail
            const prompt = detail?.prompt
            if (!prompt || !agent) return
            // Conversa nova a cada geração: só o pedido e o que a tela mostra agora (o fluxo aberto).
            agent.setMessages([])
            agent.threadId = `gen-thread-${Date.now()}`
            agent.addMessage({ id: `gen-${Date.now()}`, role: 'user', content: prompt })
            generatingRef.current = true
            const notificationId = detail?.notificationId
            notificationIdRef.current = notificationId
            reportedRef.current = false
            abortedRef.current = false
            // O canvas antes da geração: "montado" só se ela mudou alguma coisa (RCHFLW-150).
            hideGenerationOutcome()
            const before = canvasSignature()
            const generation = startCopilotGeneration()
            void copilotkit
                .runAgent({ agent })
                .then(async () => {
                    if (reportedRef.current || abortedRef.current) return
                    // O usuário saiu do editor no meio da geração (RCHFLW-284): o canvas que ela montava fechou, e
                    // qualquer aviso sobre ele ("Fluxo montado", "ainda não executa") seria sobre o que já foi
                    // descartado — saía na lista de Fluxos depois do "O fluxo gerado pela IA foi descartado".
                    if (isCopilotGenerationAbandoned(generation)) {
                        if (notificationId) notifications.hide(notificationId)
                        return
                    }
                    // O resumo do modelo ia para o chat lateral; agora a conversa é só desta geração, então ele
                    // aparece aqui — o usuário vê o que o copiloto diz ter feito ao lado do canvas montado.
                    if (notificationId) notifications.hide(notificationId)
                    const t = tRef.current as unknown as TFunction
                    const summary = resumoDaGeracao(agent.messages)
                    // RCHFLW-153: as lacunas registradas com o reportGap vão em todo aviso de fim de uma geração que
                    // terminou, fora do corte de 400 do resumo — a que o modelo só cita no texto podia ser cortada, ou
                    // sumir com o toast teal. Execução que falhou fica só no aviso vermelho e cancelada não tem aviso
                    // (o return acima).
                    const gaps = gapsWarning(t, lacunasDaGeracao(agent.messages))
                    const withGaps = (m: string) => [m, gaps].filter(Boolean).join(' — ')
                    // RCHFLW-150: a 1ª chamada do modelo era createFlow (recusado) ou showStatus (que encerra o laço)
                    // e a geração terminava com o canvas vazio sob o toast "Fluxo montado". O que conta é o canvas:
                    // vazio, ou igual ao de antes, não é fluxo montado. O texto do modelo continua no aviso — pode
                    // ser a pergunta que ele fez ao usuário (qual base usar, por exemplo).
                    const nothing = nothingBuiltKey(before)
                    if (nothing) {
                        showGenerationOutcome({
                            color: 'orange',
                            autoClose: false,
                            title: tRef.current(nothing),
                            message: withGaps(summary || tRef.current(`${nothing}Msg`)),
                        })
                        return
                    }
                    // O agente pode desistir de corrigir uma condição que as ferramentas recusaram (ou o fluxo já
                    // tinha uma): o fluxo montado não roda. Dizer "montado" aí seria o silêncio do RCHFLW-116 — o
                    // aviso nomeia o nó e o campo, como o Executar do editor, junto com o resumo do copiloto.
                    const problems = generatedFlowProblems(t)
                    const missingBases = await unknownKnowledgeBases(t)
                    // A conferência das bases é um GET: "Descartar e sair" durante ele também fecha o editor, e o
                    // aviso que viesse depois sairia na lista de Fluxos (revisão do RCHFLW-284).
                    if (isCopilotGenerationAbandoned(generation)) return
                    const invalid = [problems, missingBases].filter(Boolean).join(' ')
                    if (invalid) {
                        showGenerationOutcome({
                            color: 'orange',
                            autoClose: false,
                            title: tRef.current('editor.ai.doneInvalid'),
                            message: withGaps([summary, invalid].filter(Boolean).join(' — ')),
                        })
                        return
                    }
                    // Nenhuma ligação: roda em sequência, na ordem de criação, mas provavelmente não é o que o pedido
                    // descrevia (QA8 CP-05). Avisa sem dizer que não executa.
                    if (semLigacoes()) {
                        showGenerationOutcome({
                            color: 'orange',
                            autoClose: false,
                            title: tRef.current('editor.ai.doneNoEdges'),
                            message: withGaps([summary, tRef.current('editor.ai.doneNoEdgesMsg')].filter(Boolean).join(' — ')),
                        })
                        return
                    }
                    // Roda, mas a decisão que falhar não vai só ao humano (RCHFLW-155), ou um caso declarado do switch
                    // ficou sem aresta e termina sem resposta (RCHFLW-149): não é "montado" sem ressalva.
                    const unsafe = failedDecisionWarning(t)
                    const openCases = casesWithoutEdgeWarning(t)
                    if (unsafe || openCases) {
                        showGenerationOutcome({
                            color: 'orange',
                            autoClose: false,
                            title: tRef.current(unsafe ? 'editor.ai.doneHumanPath' : 'editor.ai.doneCasesWithoutEdge'),
                            message: withGaps([summary, [unsafe, openCases].filter(Boolean).join(' ')].filter(Boolean)
                                .join(' — ')),
                        })
                        return
                    }
                    // Montado e roda, mas sem parte do pedido: também não é "montado" sem ressalva — e o teal some.
                    if (gaps) {
                        showGenerationOutcome({
                            color: 'orange',
                            autoClose: false,
                            title: tRef.current('editor.ai.doneGaps'),
                            message: withGaps(summary || tRef.current('editor.ai.doneMsg')),
                        })
                        return
                    }
                    showGenerationOutcome({
                        color: 'teal',
                        autoClose: 12000,
                        title: tRef.current('editor.ai.done'),
                        message: summary || tRef.current('editor.ai.doneMsg'),
                    })
                })
                .catch((error: unknown) => {
                    if (!isCopilotAbort(error)) report(error)
                })
                .finally(() => {
                    generatingRef.current = false
                    notificationIdRef.current = undefined
                })
        }
        window.addEventListener(COPILOT_GENERATE_EVENT, onGenerate)
        return () => {
            window.removeEventListener(COPILOT_GENERATE_EVENT, onGenerate)
            unsubscribe()
        }
    }, [agent, copilotkit])

    return null
}

/**
 * O que impede o fluxo montado de executar — a mesma regra do Executar do editor (runBlockers), em texto para o
 * aviso; vazio quando nada impede. Inclui a condição sem expressão: quando o configureNode recusa a expressão e o
 * agente desiste, o nó fica sem ela, e isso também não pode sair como "fluxo montado".
 */
export function generatedFlowProblems(t: TFunction): string {
    const snapshot = useFlowStore.getState().getCanvasSnapshot()
    const steps = snapshot.steps.map(s => ({
        id: s.id, label: s.label, componentId: s.componentId, type: s.type, config: s.config,
    }))
    // Com as arestas, como o Executar: o Gerar com IA que renomeia um caso ("comercial" → "vendas") e deixa a aresta
    // no nome antigo é avisado ao terminar, e não só quando alguém executa (RCHFLW-147).
    // Nó solto sai logo abaixo, com a frase do aviso do canvas — não repete pelo bloqueio do Executar (QA8 ED-20).
    const { looseNodes: _soltos, ...blockers } = runBlockers(steps, snapshot.connections)
    void _soltos
    const parts = hasRunBlockers(blockers) ? [runBlockersMessage(t, blockers)] : []
    // Nó solto: o servidor recusa o fluxo antes do primeiro passo (ExecutableNodesValidator, RCHFLW-135). A geração
    // que criou os nós e não os ligou saía como "montado" (RCHFLW-150/189) — é a regra do aviso do canvas.
    const { nodes, edges } = useFlowStore.getState()
    const loose = disconnectedNodes(nodes, edges)
    // Sem NENHUMA aresta o servidor roda os nós na ordem de criação (ExecutableNodesValidator): não é "não executa"
    // (QA8 CP-05 — o fluxo assim terminava COMPLETED sob esse título). Esse caso tem aviso próprio (semLigacoes).
    if (loose.length && edges.length > 0) {
        const names = loose.map(n => (n.data?.label ? String(n.data.label) : n.id)).join(', ')
        parts.push(t('editor.disconnectedWarning.message', { names }))
    }
    return parts.join(' ')
}

/** Passos e ligações do canvas, sem posição: arrastar um nó não é "montar o fluxo". */
function canvasSignature(): string {
    const { steps, connections } = useFlowStore.getState().getCanvasSnapshot()
    return JSON.stringify({
        steps: steps.map(s => [s.id, s.componentId, s.type, s.label, s.config ?? null]),
        connections: connections.map(c => [c.sourceId, c.targetId, c.branch ?? null, c.condition ?? null,
            c.isErrorPath ?? false]),
    })
}

/** A chave do aviso quando a geração não produziu nada (canvas sem passo, ou igual ao de antes); vazio se produziu. */
function nothingBuiltKey(before: string): string {
    const runnable = useFlowStore.getState().getCanvasSnapshot().steps.filter(s => !isAnnotationStep(s))
    if (runnable.length === 0) return 'editor.ai.doneEmpty'
    return canvasSignature() === before ? 'editor.ai.doneUnchanged' : ''
}

/**
 * Os nós de busca/RAG cuja base de conhecimento não existe (RCHFLW-152): o copiloto gravava "default", "faq-geral"
 * ou o nome da base, e a execução falhava com "a base de conhecimento ... não existe". Mesma regra do aviso do
 * painel (KnowledgeBaseField): só com a lista carregada — se ela não carrega, não se sabe, e nada é afirmado.
 */
async function unknownKnowledgeBases(t: TFunction): Promise<string> {
    const withBase = useFlowStore.getState().getCanvasSnapshot().steps
        .filter(s => KNOWLEDGE_NODE_TYPES.has(String(s.componentId ?? s.type ?? '')) && knowledgeBaseOf(s.config))
    if (withBase.length === 0) return ''
    let ids: Set<string>
    try {
        const bases = await knowledgeApi.listBases()
        ids = new Set((Array.isArray(bases) ? bases : []).map(b => b.id))
    } catch {
        return ''
    }
    return withBase
        .filter(s => !ids.has(knowledgeBaseOf(s.config)!))
        .map(s => `"${s.label || s.id}": ${t('editor.properties.fields.knowledgeBaseMissing', {
            value: knowledgeBaseOf(s.config),
        })}`)
        .join(' ')
}

/** Os casos declarados de switch sem aresta (ver humanPath.switchCasesWithoutEdge), ou vazio. */
function casesWithoutEdgeWarning(t: TFunction): string {
    const { steps, connections } = useFlowStore.getState().getCanvasSnapshot()
    return switchCasesWithoutEdge(steps, connections)
        .map(({ step, cases }) => t('editor.ai.casesWithoutEdge', {
            node: `"${step.label || step.id}"`, cases: cases.map(c => `"${c}"`).join(', '),
        }))
        .join(' ')
}

/** O aviso do RCHFLW-155 (ver humanPath), ou vazio. */
function failedDecisionWarning(t: TFunction): string {
    const { steps, connections } = useFlowStore.getState().getCanvasSnapshot()
    const missing = failedDecisionMissesHuman(steps, connections)
    if (missing.length === 0) return ''
    return t('editor.ai.failedDecisionMissesHuman', {
        nodes: missing.map(s => `"${s.label || s.id}"`).join(', '),
    })
}

/** As lacunas registradas (ver {@link lacunasDaGeracao}), numa frase para o aviso, ou vazio. */
function gapsWarning(t: TFunction, items: string[]): string {
    if (items.length === 0) return ''
    return t('editor.ai.gaps', { items: items.map(i => `"${i}"`).join(', ') })
}

type GenerationMessage = {
    role?: string
    content?: unknown
    toolCalls?: { id: string; function?: { name?: string; arguments?: string } }[]
    toolCallId?: string
}

/**
 * As capacidades que o agente registrou com o {@link REPORT_GAP_TOOL} na conversa da geração, na ordem das chamadas
 * e sem repetir (sem diferença de maiúsculas). Conta o resultado devolvido pela ferramenta, não os argumentos: só a
 * chamada executada e aceita ({@code ok:true}) é lacuna. Sem resultado (o CopilotKit pula a ferramenta de outro
 * agente), com erro ("Error: …") ou recusada, não entra.
 */
export function lacunasDaGeracao(messages: ReadonlyArray<GenerationMessage>): string[] {
    const results = new Map<string, unknown>()
    for (const m of messages) {
        if (m.role === 'tool' && m.toolCallId) results.set(m.toolCallId, m.content)
    }
    const seen = new Set<string>()
    const items: string[] = []
    for (const m of messages) {
        if (m.role !== 'assistant') continue
        for (const call of m.toolCalls ?? []) {
            if (call.function?.name !== REPORT_GAP_TOOL) continue
            const content = results.get(call.id)
            if (typeof content !== 'string') continue
            let result: unknown
            try {
                result = JSON.parse(content)
            } catch {
                continue
            }
            const { ok, capability } = (result ?? {}) as { ok?: unknown; capability?: unknown }
            if (ok !== true || typeof capability !== 'string' || !capability.trim()) continue
            const item = capability.trim()
            const key = item.toLowerCase()
            if (seen.has(key)) continue
            seen.add(key)
            items.push(item)
        }
    }
    return items
}

/** O último texto do assistente na conversa da geração (o resumo que o prompt pede), limitado para um aviso. */
function resumoDaGeracao(messages: ReadonlyArray<{ role?: string; content?: unknown }>): string {
    for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i]
        if (m.role === 'assistant' && typeof m.content === 'string' && m.content.trim()) {
            // O aviso é texto puro: o Markdown do modelo aparecia cru, com os asteriscos (QA8 ED-10).
            const texto = semMarkdown(m.content)
            return texto.length > 400 ? `${texto.slice(0, 400)}…` : texto
        }
    }
    return ''
}

/** Tira a marcação Markdown mais comum (negrito, itálico, código, títulos, marcadores) e junta as linhas. */
export function semMarkdown(texto: string): string {
    return texto
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/`([^`]*)`/g, '$1')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/__([^_]+)__/g, '$1')
        .replace(/(^|\s)[*_]([^*_\n]+)[*_](?=\s|[.,;:!?]|$)/g, '$1$2')
        .replace(/^\s{0,3}#{1,6}\s+/gm, '')
        .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '')
        .replace(/\s*\n+\s*/g, ' ')
        .trim()
}

/** Dois ou mais nós executáveis e nenhuma aresta: o servidor roda na ordem de criação (QA8 CP-05). */
export function semLigacoes(): boolean {
    const { nodes, edges } = useFlowStore.getState()
    return edges.length === 0 && disconnectedNodes(nodes, edges).length >= 2
}
