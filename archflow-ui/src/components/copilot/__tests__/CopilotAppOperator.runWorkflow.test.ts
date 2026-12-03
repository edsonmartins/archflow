/**
 * runWorkflow do Copilot (RCHFLW-243): a mesma checagem do Rodar da lista ("Execução impedida"), a entrada pedida
 * quando o fluxo a lê, o corpo do Rodar (toExecuteBody) e a navegação ao detalhe da execução.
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
  list: vi.fn(async () => []), create: vi.fn(), get: vi.fn(), deployment: vi.fn(), version: vi.fn(),
}))

vi.mock('@copilotkit/react-core/v2', () => ({
  useAgentContext: () => {},
  useFrontendTool: (tool: { name: string; handler: Handler }) => { tools.set(tool.name, tool) },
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
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' } }),
}))

import CopilotAppOperator from '../CopilotAppOperator'
import { useWorkflowStore } from '../../../stores/workflow-store'
import { useFlowStore } from '../../FlowCanvas/store/useFlowStore'
import { ApiError } from '../../../services/api'
import i18next from 'i18next'
import en from '../../../i18n/locales/en.json'

// A recusa devolvida ao modelo é o aviso em inglês (i18next.getFixedT('en')).
beforeAll(async () => {
  await i18next.init({ lng: 'en', resources: { en: { translation: en } }, interpolation: { escapeValue: false } })
})

let root: Root | undefined
let container: HTMLDivElement | undefined
let pathname = ''

function Probe() {
  pathname = useLocation().pathname
  return null
}

async function mount() {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(h(MemoryRouter, { initialEntries: ['/workflows'] }, h(CopilotAppOperator), h(Probe)))
  })
}

const run = (args: Record<string, unknown>) => act(() => tools.get('runWorkflow')!.handler(args))

/** Entrada → LLM Chat: lê a entrada do run. */
const leEntrada = {
  id: 'wf-1', metadata: { name: 'Com entrada' }, configuration: {},
  steps: [
    { id: 'entrada', type: 'input', componentId: 'input', label: 'Entrada', configuration: {},
      connections: [{ targetId: 'chat' }] },
    { id: 'chat', type: 'llm-chat', componentId: 'llm-chat', label: 'Chat', configuration: {}, connections: [] },
  ],
}
/** Um LLM Chat só, sem Entrada nem ${input}: roda sem entrada. */
const semEntrada = {
  id: 'wf-1', metadata: { name: 'Sem entrada' }, configuration: {},
  steps: [{ id: 'chat', type: 'llm-chat', componentId: 'llm-chat', label: 'Chat', configuration: {}, connections: [] }],
}
/** Condição sem expressão: o Rodar da lista avisa "Execução impedida". */
const impedido = {
  id: 'wf-1', metadata: { name: 'Impedido' }, configuration: {},
  steps: [{ id: 'cond', type: 'condition', componentId: 'condition', label: 'Confere', configuration: {},
    connections: [] }],
}

beforeEach(() => {
  tools.clear(); post.mockReset(); show.mockReset()
  Object.values(workflowApiMock).forEach(m => m.mockReset())
  workflowApiMock.list.mockResolvedValue([])
  // Sem versão em PRODUCTION: o /execute roda o rascunho (workflowApi.get).
  workflowApiMock.deployment.mockRejectedValue(new ApiError(404, 'not found'))
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  useWorkflowStore.setState({
    workflowsStatus: 'loaded',
    workflows: [{ id: 'wf-1', name: 'Fluxo', stepCount: 2 }] as never,
    fetchWorkflows: vi.fn(async () => {}) as never,
  })
  useFlowStore.setState({ canvasApi: null, pendingCanvasOps: [], pendingCanvasTarget: null })
})

afterEach(async () => {
  if (root) await act(async () => { root!.unmount() })
  container?.remove()
  root = undefined; container = undefined
})

describe('runWorkflow (RCHFLW-243)', () => {
  it('fluxo impedido não executa: recusa com o motivo e o aviso "Execução impedida"', async () => {
    workflowApiMock.get.mockResolvedValue(impedido)
    await mount()
    const r = await run({ workflowId: 'wf-1', input: 'oi' }) as { ok: boolean; error: string }
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/^run blocked: /)
    expect(r.error).toContain('"Confere"')
    expect(post).not.toHaveBeenCalled()
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ title: 'editor.notif.runBlocked', color: 'red' }))
  })

  it('fluxo que lê a entrada, sem `input`: recusa pedindo a entrada ao usuário', async () => {
    workflowApiMock.get.mockResolvedValue(leEntrada)
    await mount()
    const r = await run({ workflowId: 'wf-1' }) as { ok: boolean; error: string }
    expect(r).toMatchObject({ ok: false })
    expect(r.error).toContain('Ask the user')
    expect(post).not.toHaveBeenCalled()
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: 'copilot.tools.runNeedsInput' }))
  })

  it('com `input` envia o corpo do Rodar da lista: texto → {input}, objeto JSON → variáveis', async () => {
    workflowApiMock.get.mockResolvedValue(leEntrada)
    post.mockResolvedValue({ executionId: 'exec-1', status: 'RUNNING' })
    await mount()
    expect(await run({ workflowId: 'wf-1', input: 'pedido 42' })).toMatchObject({ ok: true, executionId: 'exec-1' })
    expect(post).toHaveBeenLastCalledWith('/workflows/wf-1/execute', { input: 'pedido 42' })
    await run({ workflowId: 'wf-1', input: '{"cliente": "ACME"}' })
    expect(post).toHaveBeenLastCalledWith('/workflows/wf-1/execute', { cliente: 'ACME' })
    // Vazio explícito (o usuário quis rodar sem entrada) vale, como no modal.
    await run({ workflowId: 'wf-1', input: '' })
    expect(post).toHaveBeenLastCalledWith('/workflows/wf-1/execute', {})
  })

  it('fluxo que não lê a entrada roda sem ela', async () => {
    workflowApiMock.get.mockResolvedValue(semEntrada)
    post.mockResolvedValue({ executionId: 'exec-2', status: 'RUNNING' })
    await mount()
    expect(await run({ workflowId: 'wf-1' })).toMatchObject({ ok: true })
    expect(post).toHaveBeenCalledWith('/workflows/wf-1/execute', {})
  })

  it('depois de iniciar, abre o detalhe da execução (não a lista)', async () => {
    workflowApiMock.get.mockResolvedValue(semEntrada)
    post.mockResolvedValue({ executionId: 'exec-3', status: 'RUNNING' })
    await mount()
    await run({ workflowId: 'wf-1' })
    expect(pathname).toBe('/executions/exec-3')
  })
})

describe('readsRunInput', () => {
  it('Entrada, ${input} na mensagem do chat ou na condition da aresta contam; o resto não', async () => {
    const { readsRunInput } = await import('../../FlowCanvas/controlExpressions')
    expect(readsRunInput([{ id: 'e', componentId: 'input' }])).toBe(true)
    expect(readsRunInput([{ id: 'c', componentId: 'llm-chat', config: { userMessage: 'Resuma: ${input}' } }])).toBe(true)
    expect(readsRunInput([{ id: 'c', componentId: 'llm-chat' }], ["${input.tipo} == 'x'"])).toBe(true)
    expect(readsRunInput([{ id: 'c', componentId: 'llm-chat', config: { userMessage: '${c2.output}' } }])).toBe(false)
  })
})
