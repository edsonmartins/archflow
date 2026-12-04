/**
 * Revisão do retrabalho do RCHFLW-307: a releitura da lista que o runWorkflow faz antes de recusar um nome fora dela,
 * com o store REAL (o fetchWorkflows de verdade) e só a API dublada.
 *
 * <ul>
 *   <li>O GET da releitura parado prendia o handler sem prazo; quando voltava, o fluxo rodava e a tela navegava para a
 *       execução, muito depois do pedido.</li>
 *   <li>O Parar do chat (ctx.signal) não impedia o POST /execute.</li>
 *   <li>Trocando de tenant (ou saindo e entrando outro usuário) durante a releitura, o handler resolvia o nome na lista
 *       do tenant novo e executava o fluxo homônimo de lá.</li>
 * </ul>
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router-dom'

type Handler = (args: Record<string, unknown>, ctx?: unknown) => Promise<unknown>
const tools = vi.hoisted(() => new Map<string, { handler: Handler }>())
const post = vi.hoisted(() => vi.fn())
const show = vi.hoisted(() => vi.fn())
const workflowApiMock = vi.hoisted(() => ({
  list: vi.fn(), create: vi.fn(), get: vi.fn(), deployment: vi.fn(), version: vi.fn(),
}))

vi.mock('@copilotkit/react-core/v2', () => ({
  useAgentContext: () => {},
  // Como o hook real: a 1ª registração fica.
  useFrontendTool: (tool: { name: string; handler: Handler }) => {
    if (!tools.has(tool.name)) tools.set(tool.name, tool)
  },
}))
vi.mock('@mantine/notifications', () => ({ notifications: { show, hide: vi.fn(), update: vi.fn() } }))
vi.mock('../../../services/api', async (importOriginal) => ({
  ApiError: (await importOriginal<typeof import('../../../services/api')>()).ApiError,
  api: { post },
  workflowApi: workflowApiMock,
  executionApi: {},
}))
vi.mock('../../../services/knowledge-api', () => ({ knowledgeApi: { listBases: vi.fn(async () => []) } }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string, o?: Record<string, unknown>) => (o ? `${k} ${JSON.stringify(o)}` : k),
    i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' },
  }),
}))

import CopilotAppOperator, { RUN_LIST_REREAD_TIMEOUT_MS } from '../CopilotAppOperator'
import { useWorkflowStore, onSessionEnded, onTenantChanged } from '../../../stores/workflow-store'
import { useFlowStore } from '../../FlowCanvas/store/useFlowStore'
import { ApiError } from '../../../services/api'
import i18next from 'i18next'
import en from '../../../i18n/locales/en.json'

beforeAll(async () => {
  await i18next.init({ lng: 'en', resources: { en: { translation: en } }, interpolation: { escapeValue: false } })
})

const resumo = (id: string, name: string) => ({
  id, name, description: '', version: '1.0.0', status: 'draft', updatedAt: '', stepCount: 1,
})
/** Um passo de Saída: roda sem entrada e sem bloqueio. */
const documento = (id: string, name: string) => ({
  id, metadata: { name }, configuration: {},
  steps: [{ id: 'saida', type: 'output', componentId: 'output', label: 'Saída', configuration: {}, connections: [] }],
})

function adiado<T>() {
  let resolver!: (v: T) => void
  let rejeitar!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolver = res; rejeitar = rej })
  return { promise, resolver, rejeitar }
}

let root: Root | undefined
let container: HTMLDivElement | undefined
let pathname = ''

function Probe() {
  pathname = useLocation().pathname
  return null
}

const esvazia = () => act(() => new Promise((r) => setTimeout(r, 0)))

/** Monta o operador: a montagem lê a lista (a resposta é a que o teste deixou no dublê). */
async function mount() {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(h(MemoryRouter, { initialEntries: ['/workflows'] }, h(CopilotAppOperator), h(Probe)))
  })
  await esvazia()
}

/** Chama a ferramenta sem esperar: o teste decide quando o GET parado volta. */
function chama(args: Record<string, unknown>, ctx?: unknown) {
  const estado: { resultado?: Record<string, unknown> } = {}
  const promessa = tools.get('runWorkflow')!.handler(args, ctx)
    .then((r) => { estado.resultado = r as Record<string, unknown>; return estado.resultado })
  return { estado, promessa }
}

/** A recusa "não consegui ler a lista": nada sai para a API e nada é executado. */
function esperaRecusaDeLeitura(r: Record<string, unknown> | undefined, ref: string) {
  expect(r?.ok).toBe(false)
  expect(r?.error).toContain('could not be read')
  expect(r?.error).toContain('do not say that it does not exist')
  expect(r).not.toHaveProperty('workflowId')
  expect(show).toHaveBeenCalledWith(expect.objectContaining({
    color: 'red', title: 'copilot.tools.runFailed',
    message: `copilot.tools.runListUnavailable {"workflowId":"${ref}"}`,
  }))
}

beforeEach(() => {
  tools.clear(); post.mockReset(); show.mockReset()
  Object.values(workflowApiMock).forEach((m) => m.mockReset())
  // Sem versão em PRODUCTION: o /execute roda o rascunho (workflowApi.get).
  workflowApiMock.deployment.mockRejectedValue(new ApiError(404, 'not found'))
  workflowApiMock.list.mockResolvedValue([])
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  useFlowStore.setState({ canvasApi: null, pendingCanvasOps: [], pendingCanvasTarget: null })
  // Descarta a geração, a leitura em voo e a lista do teste anterior (são do módulo do store).
  onSessionEnded()
  pathname = ''
})

afterEach(async () => {
  vi.useRealTimers()
  if (root) await act(async () => { root!.unmount() })
  container?.remove()
  root = undefined; container = undefined
})

describe('releitura do runWorkflow com prazo (revisão do RCHFLW-307)', () => {
  it('lista "failed" e o GET da releitura parado: recusa no prazo, e a volta tardia do GET não executa nada', async () => {
    // F5 com o servidor fora: a lista não carregou.
    workflowApiMock.list.mockRejectedValue(new Error('HTTP 502'))
    await mount()
    expect(useWorkflowStore.getState().workflowsStatus).toBe('failed')

    const parado = adiado<unknown[]>()
    workflowApiMock.list.mockReset()
    workflowApiMock.list.mockReturnValueOnce(parado.promise)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    const { estado, promessa } = chama({ workflowId: 'Atendimento' })
    await act(async () => { await vi.advanceTimersByTimeAsync(RUN_LIST_REREAD_TIMEOUT_MS - 1) })
    expect(estado.resultado).toBeUndefined()
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })

    esperaRecusaDeLeitura(estado.resultado, 'Atendimento')

    // O GET parado volta com o fluxo: a ferramenta já respondeu, e nada é executado nem aberto.
    workflowApiMock.get.mockResolvedValue(documento('wf-a7e0d1c3', 'Atendimento'))
    post.mockResolvedValue({ executionId: 'exec-tardia', status: 'RUNNING' })
    await act(async () => { parado.resolver([resumo('wf-a7e0d1c3', 'Atendimento')]); await promessa })
    await act(async () => { await vi.advanceTimersByTimeAsync(10) })
    expect(useWorkflowStore.getState().workflows.map((w) => w.id)).toEqual(['wf-a7e0d1c3'])
    expect(post).not.toHaveBeenCalled()
    expect(pathname).toBe('/workflows')
  })

  it('lista "loading" com o GET da tela parado: junta-se a ele sem pedir outro, e recusa no prazo', async () => {
    // O GET da montagem fica parado: a lista segue "loading".
    const parado = adiado<unknown[]>()
    workflowApiMock.list.mockReset()
    workflowApiMock.list.mockReturnValueOnce(parado.promise)
    await mount()
    expect(useWorkflowStore.getState().workflowsStatus).toBe('loading')
    const getsAntes = workflowApiMock.list.mock.calls.length
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    const { estado, promessa } = chama({ workflowId: 'Atendimento' })
    await act(async () => { await vi.advanceTimersByTimeAsync(RUN_LIST_REREAD_TIMEOUT_MS) })

    expect(workflowApiMock.list.mock.calls.length).toBe(getsAntes)
    esperaRecusaDeLeitura(estado.resultado, 'Atendimento')
    post.mockResolvedValue({ executionId: 'exec-tardia', status: 'RUNNING' })
    await act(async () => { parado.resolver([resumo('wf-a7e0d1c3', 'Atendimento')]); await promessa })
    expect(post).not.toHaveBeenCalled()
  })

  it('a releitura que volta dentro do prazo segue valendo: roda o fluxo que chegou', async () => {
    workflowApiMock.list.mockRejectedValue(new Error('HTTP 502'))
    await mount()

    const lenta = adiado<unknown[]>()
    workflowApiMock.list.mockReset()
    workflowApiMock.list.mockReturnValueOnce(lenta.promise)
    workflowApiMock.get.mockResolvedValue(documento('wf-a7e0d1c3', 'Atendimento'))
    post.mockResolvedValue({ executionId: 'exec-1', status: 'RUNNING' })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    const { promessa } = chama({ workflowId: 'Atendimento' })
    await act(async () => { await vi.advanceTimersByTimeAsync(RUN_LIST_REREAD_TIMEOUT_MS - 100) })
    await act(async () => { lenta.resolver([resumo('wf-a7e0d1c3', 'Atendimento')]); await promessa })

    expect(await promessa).toMatchObject({ ok: true, workflowId: 'wf-a7e0d1c3', executionId: 'exec-1' })
    expect(post).toHaveBeenCalledWith('/workflows/wf-a7e0d1c3/execute', {})
  })
})

describe('Parar do chat antes do POST (revisão do RCHFLW-307)', () => {
  it('o sinal abortado durante a checagem do fluxo: não executa nem navega', async () => {
    workflowApiMock.list.mockResolvedValue([resumo('wf-a7e0d1c3', 'Atendimento')])
    await mount()
    expect(useWorkflowStore.getState().workflowsStatus).toBe('loaded')

    const documentoLido = adiado<unknown>()
    workflowApiMock.get.mockReturnValueOnce(documentoLido.promise)
    post.mockResolvedValue({ executionId: 'exec-2', status: 'RUNNING' })
    const parar = new AbortController()

    const { promessa } = chama({ workflowId: 'wf-a7e0d1c3' }, { signal: parar.signal })
    await esvazia()
    parar.abort()
    await act(async () => { documentoLido.resolver(documento('wf-a7e0d1c3', 'Atendimento')); await promessa })

    expect(await promessa).toMatchObject({ ok: false, workflowId: 'wf-a7e0d1c3', workflowName: 'Atendimento' })
    expect(post).not.toHaveBeenCalled()
    expect(pathname).toBe('/workflows')
  })

  it('sem sinal (ou não abortado) executa como antes', async () => {
    workflowApiMock.list.mockResolvedValue([resumo('wf-a7e0d1c3', 'Atendimento')])
    await mount()
    workflowApiMock.get.mockResolvedValue(documento('wf-a7e0d1c3', 'Atendimento'))
    post.mockResolvedValue({ executionId: 'exec-3', status: 'RUNNING' })

    const { promessa } = chama({ workflowId: 'wf-a7e0d1c3' }, { signal: new AbortController().signal })
    await act(async () => { await promessa })

    expect(await promessa).toMatchObject({ ok: true, executionId: 'exec-3' })
    expect(pathname).toBe('/executions/exec-3')
  })
})

describe('tenant que muda durante a releitura (revisão do RCHFLW-307)', () => {
  const trocas = [
    ['sai da personificação (troca de tenant)', async () => {
      await act(async () => { onTenantChanged() })
      await esvazia()
    }],
    ['sai e entra outro usuário na mesma aba', async () => {
      await act(async () => { onSessionEnded() })
      await act(async () => { await useWorkflowStore.getState().fetchWorkflows() })
    }],
  ] as const

  for (const [como, troca] of trocas) {
    it(`${como}: recusa sem decidir pela lista do outro tenant, e não executa o homônimo de lá`, async () => {
      // Tenant A: a lista carregada não tem "Faturamento".
      workflowApiMock.list.mockResolvedValue([resumo('wf-aaaa0001', 'Outro')])
      await mount()
      expect(useWorkflowStore.getState().workflowsStatus).toBe('loaded')

      const releituraDeA = adiado<unknown[]>()
      workflowApiMock.list.mockReset()
      workflowApiMock.list.mockReturnValueOnce(releituraDeA.promise)
      const { promessa } = chama({ workflowId: 'Faturamento' })
      await esvazia()

      // A lista do tenant novo chega antes da releitura de A, e tem um "Faturamento".
      workflowApiMock.list.mockResolvedValue([resumo('wf-bbbb0002', 'Faturamento')])
      await troca()
      expect(useWorkflowStore.getState().workflows.map((w) => w.id)).toEqual(['wf-bbbb0002'])
      workflowApiMock.get.mockResolvedValue(documento('wf-bbbb0002', 'Faturamento'))
      post.mockResolvedValue({ executionId: 'exec-B', status: 'RUNNING' })

      await act(async () => { releituraDeA.resolver([resumo('wf-aaaa0001', 'Outro')]); await promessa })

      esperaRecusaDeLeitura(await promessa, 'Faturamento')
      expect(workflowApiMock.get).not.toHaveBeenCalled()
      expect(post).not.toHaveBeenCalled()
      expect(pathname).toBe('/workflows')
    })
  }
})
