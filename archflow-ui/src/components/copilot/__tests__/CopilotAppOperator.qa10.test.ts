/**
 * Reteste da QA8 na QA10 (RCHFLW-284, RCHFLW-295): o runWorkflow do Copilot lia a lista de fluxos da 1ª renderização.
 *
 * <p>O useFrontendTool do CopilotKit v2 registra a ferramenta num efeito que só depende do nome (e de `available`),
 * então o handler que fica é o da montagem — quando a lista ainda carregava. Os outros testes do operador guardam o
 * handler de cada renderização e não viam isso; aqui o dublê guarda só o PRIMEIRO, como a biblioteca.</p>
 *
 * <p>O `t` devolve a chave com as opções, para o teste ver o que vai no texto (nome ou id).</p>
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { createElement as h, act, Fragment } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useBlocker } from 'react-router-dom'
import { MemoryDataRouter } from '../../../lib/__tests__/roteadorDeTeste'

type Handler = (args: Record<string, unknown>, ctx?: unknown) => Promise<unknown>
const tools = vi.hoisted(() => new Map<string, { handler: Handler }>())
const post = vi.hoisted(() => vi.fn())
const show = vi.hoisted(() => vi.fn())
const workflowApiMock = vi.hoisted(() => ({
  list: vi.fn(async () => []), create: vi.fn(), get: vi.fn(), deployment: vi.fn(), version: vi.fn(),
}))

vi.mock('@copilotkit/react-core/v2', () => ({
  useAgentContext: () => {},
  // Como o hook real: a 1ª registração fica (o efeito não roda de novo a cada renderização).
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

import CopilotAppOperator from '../CopilotAppOperator'
import { useWorkflowStore } from '../../../stores/workflow-store'
import { useFlowStore } from '../../FlowCanvas/store/useFlowStore'
import { ApiError } from '../../../services/api'
import i18next from 'i18next'
import en from '../../../i18n/locales/en.json'

beforeAll(async () => {
  await i18next.init({ lng: 'en', resources: { en: { translation: en } }, interpolation: { escapeValue: false } })
})

const FLUXOS = [
  { id: 'wf-01599cb5', name: 'qa10-g7a-copilot-CP2-simples', stepCount: 3 },
  { id: 'wf-5e1f0a11', name: 'qa10-g7a-copilot-CP2-vazio', stepCount: 0 },
  { id: 'wf-a9ad2c93', name: 'qa10-g7a-copilot-entrada-saida', stepCount: 2 },
]

/** Entrada → Saída: lê a entrada do run. */
const entradaSaida = {
  id: 'wf-a9ad2c93', metadata: { name: 'qa10-g7a-copilot-entrada-saida' }, configuration: {},
  steps: [
    { id: 'entrada', type: 'input', componentId: 'input', label: 'Entrada', configuration: {},
      connections: [{ targetId: 'saida' }] },
    { id: 'saida', type: 'output', componentId: 'output', label: 'Saída', configuration: {}, connections: [] },
  ],
}

let root: Root | undefined
let container: HTMLDivElement | undefined

/** Monta com a lista ainda carregando (F5) e só depois a carrega: é o handler da montagem que vai ser chamado. */
async function mountThenLoad() {
  useWorkflowStore.setState({
    workflowsStatus: 'loading', workflows: [], fetchWorkflows: vi.fn(async () => {}) as never,
  })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => { root!.render(h(MemoryRouter, { initialEntries: ['/workflows'] }, h(CopilotAppOperator))) })
  await act(async () => { useWorkflowStore.setState({ workflowsStatus: 'loaded', workflows: FLUXOS as never }) })
}

const run = (args: Record<string, unknown>) => act(() => tools.get('runWorkflow')!.handler(args))

beforeEach(() => {
  tools.clear(); post.mockReset(); show.mockReset()
  Object.values(workflowApiMock).forEach(m => m.mockReset())
  workflowApiMock.deployment.mockRejectedValue(new ApiError(404, 'not found'))
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  useFlowStore.setState({ canvasApi: null, pendingCanvasOps: [], pendingCanvasTarget: null })
})

afterEach(async () => {
  if (root) await act(async () => { root!.unmount() })
  container?.remove()
  root = undefined; container = undefined
})

describe('runWorkflow lê a lista de agora, não a da montagem (RCHFLW-284 CP-08)', () => {
  it('wf-demo-001 com a lista já carregada: "não há fluxo", sem chamar a API', async () => {
    await mountThenLoad()

    const r = await run({ workflowId: 'wf-demo-001' }) as { ok: boolean; error: string }

    expect(r.ok).toBe(false)
    expect(r.error).toContain('there is no workflow "wf-demo-001"')
    expect(workflowApiMock.get).not.toHaveBeenCalled()
    expect(post).not.toHaveBeenCalled()
    expect(show).toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringContaining('copilot.tools.runUnknown'),
    }))
  })

  it('fluxo sem passos: o aviso de que não tem passos, com o nome — não a "Execução impedida"', async () => {
    await mountThenLoad()
    workflowApiMock.get.mockResolvedValue({ ...entradaSaida, id: 'wf-5e1f0a11', steps: [] })

    const r = await run({ workflowId: 'qa10-g7a-copilot-CP2-vazio' }) as { ok: boolean; error: string }

    expect(r).toMatchObject({ ok: false })
    expect(r.error).toContain('wf-5e1f0a11 has no steps')
    expect(show).toHaveBeenCalledWith(expect.objectContaining({
      message: 'copilot.tools.runEmpty {"name":"qa10-g7a-copilot-CP2-vazio"}',
    }))
    expect(show).not.toHaveBeenCalledWith(expect.objectContaining({ title: 'editor.notif.runBlocked' }))
    expect(post).not.toHaveBeenCalled()
  })

  it('id sem o "wf-" resolve pela lista carregada depois da montagem', async () => {
    await mountThenLoad()
    workflowApiMock.get.mockResolvedValue({ ...entradaSaida, id: 'wf-01599cb5', steps: [entradaSaida.steps[1]] })
    post.mockResolvedValue({ executionId: 'exec-1', status: 'RUNNING' })

    expect(await run({ workflowId: '01599cb5' })).toMatchObject({ ok: true, executionId: 'exec-1' })
    expect(post).toHaveBeenCalledWith('/workflows/wf-01599cb5/execute', {})
  })
})

/**
 * Revisão do RCHFLW-284: com a lista de agora, as recusas da lista passaram a valer — e ela fica velha. O Salvar
 * (updateWorkflow) não mexe no stepCount dela, e um fluxo criado depois da carga (outra aba) não está nela.
 */
describe('runWorkflow não recusa pela lista velha (revisão do RCHFLW-284)', () => {
  it('stepCount 0 na lista, mas o documento salvo tem passos: roda', async () => {
    await mountThenLoad()
    // Criado pelo chat com steps: [], montado e salvo: a lista continua dizendo 0 passos.
    workflowApiMock.get.mockResolvedValue({ ...entradaSaida, id: 'wf-5e1f0a11', steps: [entradaSaida.steps[1]] })
    post.mockResolvedValue({ executionId: 'exec-2', status: 'RUNNING' })

    expect(await run({ workflowId: 'wf-5e1f0a11' })).toMatchObject({ ok: true, executionId: 'exec-2' })
    expect(post).toHaveBeenCalledWith('/workflows/wf-5e1f0a11/execute', {})
    expect(show).not.toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringContaining('copilot.tools.runEmpty'),
    }))
  })

  it('versão publicada sem passos: a "Execução impedida" que aponta a versão, não "monte no editor"', async () => {
    await mountThenLoad()
    workflowApiMock.deployment.mockResolvedValue({ versionId: 'v-3' })
    workflowApiMock.version.mockResolvedValue({ id: 'v-3', number: 3, document: { ...entradaSaida, steps: [] } })

    const r = await run({ workflowId: 'wf-01599cb5' }) as { ok: boolean; error: string }

    expect(r.ok).toBe(false)
    expect(r.error).toContain('run blocked')
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ title: 'editor.notif.runBlocked' }))
    expect(show).not.toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringContaining('copilot.tools.runEmpty'),
    }))
    expect(post).not.toHaveBeenCalled()
  })

  it('fluxo que não está na lista carregada: relê a lista antes de recusar, e roda o que chegou nela', async () => {
    await mountThenLoad()
    // Criado em outra aba depois da carga: só a releitura o traz.
    const novo = { id: 'wf-7c0ffee1', name: 'qa10-outra-aba', stepCount: 1 }
    const reler = vi.fn(async () => { useWorkflowStore.setState({ workflows: [...FLUXOS, novo] as never }) })
    useWorkflowStore.setState({ fetchWorkflows: reler as never })
    workflowApiMock.get.mockResolvedValue({ ...entradaSaida, id: 'wf-7c0ffee1', steps: [entradaSaida.steps[1]] })
    post.mockResolvedValue({ executionId: 'exec-3', status: 'RUNNING' })

    expect(await run({ workflowId: 'qa10-outra-aba' })).toMatchObject({ ok: true, executionId: 'exec-3' })
    expect(reler).toHaveBeenCalledWith({ force: true })
    expect(post).toHaveBeenCalledWith('/workflows/wf-7c0ffee1/execute', {})
  })

  it('nem a lista relida o tem: "não há fluxo", sem chamar a API', async () => {
    await mountThenLoad()
    const reler = useWorkflowStore.getState().fetchWorkflows

    const r = await run({ workflowId: 'wf-demo-001' }) as { ok: boolean; error: string }

    expect(reler).toHaveBeenCalledWith({ force: true })
    expect(r.error).toContain('there is no workflow "wf-demo-001"')
    expect(workflowApiMock.get).not.toHaveBeenCalled()
    expect(post).not.toHaveBeenCalled()
  })
})

describe('entrada obrigatória nomeia o fluxo (RCHFLW-295)', () => {
  it('o aviso traz o nome do fluxo, não o id', async () => {
    await mountThenLoad()
    workflowApiMock.get.mockResolvedValue(entradaSaida)

    const r = await run({ workflowId: 'wf-a9ad2c93' }) as { ok: boolean; error: string }

    expect(r).toMatchObject({ ok: false })
    expect(post).not.toHaveBeenCalled()
    expect(show).toHaveBeenCalledWith(expect.objectContaining({
      message: 'copilot.tools.runNeedsInput {"name":"qa10-g7a-copilot-entrada-saida"}',
    }))
  })

  it('é uma pergunta: o título não é "Falha ao executar"', async () => {
    await mountThenLoad()
    workflowApiMock.get.mockResolvedValue(entradaSaida)

    await run({ workflowId: 'wf-a9ad2c93' })

    expect(show).toHaveBeenCalledWith(expect.objectContaining({
      title: 'copilot.tools.runNeedsInputTitle', color: 'orange',
    }))
    expect(show).not.toHaveBeenCalledWith(expect.objectContaining({ title: 'copilot.tools.runFailed' }))
  })
})

describe('navigateTo segurado pelo aviso de não salvo (RCHFLW-284 CP-07)', () => {
  /** O editor com alteração não salva: o useBlocker segura toda saída e abre o aviso. */
  function SeguraASaida() {
    useBlocker(true)
    return null
  }

  async function mountNoEditor(bloqueado: boolean) {
    useWorkflowStore.setState({ workflowsStatus: 'loaded', workflows: FLUXOS as never,
      fetchWorkflows: vi.fn(async () => {}) as never })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
      root!.render(h(MemoryDataRouter, { initialEntries: ['/editor/wf-01599cb5'] },
        h(Fragment, null, h(CopilotAppOperator), bloqueado ? h(SeguraASaida) : null)))
    })
  }

  // Fora do act, como o CopilotKit chama: dentro dele a troca de rota só seria aplicada no fim, depois da conferência.
  const abrir = (page: string) => tools.get('navigateTo')!.handler({ page })
  const toastDeAbrindo = () => show.mock.calls.filter(([n]) => String(n?.message).startsWith('copilot.tools.opening'))

  it('com a troca segurada: recusa e nenhum toast "Abrindo…"', async () => {
    await mountNoEditor(true)

    const r = await abrir('executions') as { ok: boolean; error: string }

    expect(r.ok).toBe(false)
    expect(r.error).toContain('not opened yet')
    expect(toastDeAbrindo()).toEqual([])
  })

  it('com a troca feita: o toast sai, com o nome do menu', async () => {
    await mountNoEditor(false)

    expect(await abrir('executions')).toEqual({ ok: true, opened: 'executions' })
    expect(toastDeAbrindo()).toEqual([[{ message: 'copilot.tools.opening {"page":"nav.executions"}' }]])
  })
})
