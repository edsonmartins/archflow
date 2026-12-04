/** Cenários do Copilot da QA8 (RCHFLW-264): navegação, rodar fluxo, papel somente leitura e geração descartada. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

type Handler = (args: Record<string, unknown>, ctx?: unknown) => Promise<unknown>
const tools = vi.hoisted(() => new Map<string, { handler: Handler }>())
const contexts = vi.hoisted(() => new Map<string, unknown>())
const post = vi.hoisted(() => vi.fn())
const show = vi.hoisted(() => vi.fn())

vi.mock('@copilotkit/react-core/v2', () => ({
  useAgentContext: ({ description, value }: { description: string; value: unknown }) => {
    contexts.set(description, value)
  },
  useFrontendTool: (tool: { name: string; handler: Handler }) => { tools.set(tool.name, tool) },
}))
vi.mock('@mantine/notifications', () => ({ notifications: { show, hide: vi.fn(), update: vi.fn() } }))
vi.mock('../../../services/api', async (importOriginal) => {
  const { ApiError } = await importOriginal<typeof import('../../../services/api')>()
  const saida = {
    id: 'saida', type: 'output', componentId: 'output', label: 'Saída', configuration: {}, connections: [],
  }
  return {
    ApiError,
    api: { post },
    workflowApi: {
      list: vi.fn(async () => []), create: vi.fn(),
      // O "sem passos" sai do documento que o /execute roda, não do stepCount da lista (revisão do RCHFLW-284). Sem
      // versão em PRODUCTION, esse documento é o rascunho.
      deployment: vi.fn(async () => { throw new ApiError(404, 'not found') }),
      get: vi.fn(async (id: string) => ({
        id, metadata: { name: id }, configuration: {}, steps: id === 'wf-d63296e1' ? [] : [saida],
      })),
    },
    executionApi: {},
  }
})
vi.mock('../../../services/knowledge-api', () => ({ knowledgeApi: { listBases: vi.fn(async () => []) } }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' } }),
}))

import CopilotAppOperator, { firstSentence, resolveWorkflowRef } from '../CopilotAppOperator'
import { COPILOT_GENERATE_AGENT_ID } from '../CopilotGenerateBridge'
import { useWorkflowStore } from '../../../stores/workflow-store'
import { useAuthStore } from '../../../stores/auth-store'
import { useFlowStore } from '../../FlowCanvas/store/useFlowStore'

const token = (roles: string[]) => `x.${btoa(JSON.stringify({ roles }))}.y`
let root: Root | undefined
let container: HTMLDivElement | undefined

async function mount(path = '/') {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => { root!.render(h(MemoryRouter, { initialEntries: [path] }, h(CopilotAppOperator))) })
}

beforeEach(() => {
  tools.clear(); contexts.clear(); post.mockReset(); show.mockReset()
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  useWorkflowStore.setState({
    workflowsStatus: 'loaded',
    workflows: [
      { id: 'wf-0a624f7c', name: 'qa8-CP2-simples', stepCount: 3 },
      { id: 'wf-d63296e1', name: 'qa8-CP2-vazio', stepCount: 0 },
    ] as never,
    fetchWorkflows: vi.fn(async () => {}) as never,
  })
  useFlowStore.setState({ canvasApi: null, pendingCanvasOps: [], pendingCanvasTarget: null })
})

afterEach(async () => {
  if (root) await act(async () => { root!.unmount() })
  container?.remove()
  root = undefined; container = undefined
  useAuthStore.setState({ token: null } as never)
})

describe('funções puras', () => {
  it('resolveWorkflowRef acha pelo id, pelo id sem "wf-" e pelo nome', () => {
    const list = [{ id: 'wf-0a624f7c', name: 'Simples' }]
    expect(resolveWorkflowRef('wf-0a624f7c', list)?.id).toBe('wf-0a624f7c')
    expect(resolveWorkflowRef('0a624f7c', list)?.id).toBe('wf-0a624f7c')
    expect(resolveWorkflowRef(' simples ', list)?.id).toBe('wf-0a624f7c')
    expect(resolveWorkflowRef('wf-demo-001', list)).toBeUndefined()
  })

  it('firstSentence corta a instrução ao modelo do toast', () => {
    expect(firstSentence('unknown node type "banana". If the user asked for an effect...'))
      .toBe('unknown node type "banana".')
  })
})

describe('runWorkflow (CP-08)', () => {
  it('id sem o prefixo "wf-" roda o fluxo certo', async () => {
    await mount()
    post.mockResolvedValue({ executionId: 'exec-1', status: 'RUNNING' })
    const r = await act(() => tools.get('runWorkflow')!.handler({ workflowId: '0a624f7c' }))
    expect(post).toHaveBeenCalledWith('/workflows/wf-0a624f7c/execute', {})
    expect(r).toMatchObject({ ok: true, executionId: 'exec-1' })
  })

  it('fluxo inexistente ou sem passos não chama a API', async () => {
    await mount()
    expect(await tools.get('runWorkflow')!.handler({ workflowId: 'wf-demo-001' })).toMatchObject({ ok: false })
    expect(await tools.get('runWorkflow')!.handler({ workflowId: 'qa8-CP2-vazio' })).toMatchObject({ ok: false })
    expect(post).not.toHaveBeenCalled()
  })
})

describe('navigateTo (CP-07)', () => {
  it('Agent lab e Voz têm página; o contexto traz o nome do menu', async () => {
    await mount()
    const paginas = [...contexts.entries()].find(([d]) => d.startsWith('Pages you can open'))![1] as Record<string, string>
    expect(paginas['agent-lab']).toBe('Agent lab')
    expect(paginas.voice).toContain('Voz')
    expect(await tools.get('navigateTo')!.handler({ page: 'agent-lab' }))
      .toEqual({ ok: true, opened: 'agent-lab' })
  })

  it('página desconhecida devolve as chaves válidas', async () => {
    await mount()
    const r = await tools.get('navigateTo')!.handler({ page: 'marketplace' }) as { ok: boolean; error: string }
    expect(r.ok).toBe(false)
    expect(r.error).toContain('agent-lab')
  })
})

describe('papel somente leitura (CP-11)', () => {
  it('EXECUTOR: addNode e createFlow são recusados com o motivo, sem fila', async () => {
    useAuthStore.setState({ token: token(['EXECUTOR']) } as never)
    await mount('/editor/wf-0a624f7c')
    expect(await tools.get('addNode')!.handler({ nodeType: 'output' }))
      .toMatchObject({ ok: false, error: expect.stringContaining('read-only') })
    expect(await tools.get('createFlow')!.handler({ name: 'x' }))
      .toMatchObject({ ok: false, error: expect.stringContaining('cannot create flows') })
    expect(useFlowStore.getState().pendingCanvasOps).toEqual([])
  })
})

describe('geração descartada (CP-04)', () => {
  it('sem o canvas da geração, o addNode do agente da geração é recusado e não vai para a fila', async () => {
    await mount('/workflows')
    const ctx = { agent: { agentId: COPILOT_GENERATE_AGENT_ID, messages: [] }, toolCall: { id: 't1' } }
    await expect(tools.get('addNode')!.handler({ nodeType: 'output' }, ctx)).rejects.toThrow('generated flow was closed')
    expect(useFlowStore.getState().pendingCanvasOps).toEqual([])
  })
})
