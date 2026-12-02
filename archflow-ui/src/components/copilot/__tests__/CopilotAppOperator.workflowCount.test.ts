/**
 * RCHFLW-208: com 352 fluxos, o copiloto contava a lista do contexto e afirmava 256. O total agora vai pronto, e só
 * quando a lista está carregada — vazia por carregamento ou falha não é "0 fluxos". O sinal é o `workflowsStatus`,
 * que só o fetchWorkflows escreve: `loading`/`error` são do store inteiro e outras ações os mexem.
 *
 * <p>RCHFLW-221: navigateTo/showStatus dizem que abrir uma página ou mostrar um status não responde a pergunta.
 * RCHFLW-214 (item 4): o pedido do "Gerar com IA" manda perguntar em vez de montar um fluxo genérico.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { waitFor } from '@testing-library/dom'

type Tool = { name: string; description: string }
const tools = vi.hoisted(() => new Map<string, Tool>())
const contexts = vi.hoisted(() => new Map<string, unknown>())
const listMock = vi.hoisted(() => vi.fn())
const getMock = vi.hoisted(() => vi.fn())

vi.mock('@copilotkit/react-core/v2', () => ({
  useAgentContext: ({ description, value }: { description: string; value: unknown }) => {
    contexts.set(description, value)
  },
  useFrontendTool: (tool: Tool) => { tools.set(tool.name, tool) },
}))
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn(), hide: vi.fn(), update: vi.fn() } }))
vi.mock('../../../services/api', () => ({
  api: { post: vi.fn() },
  workflowApi: { list: listMock, get: getMock, create: vi.fn() },
  executionApi: {},
}))
vi.mock('../../../services/knowledge-api', () => ({ knowledgeApi: { listBases: vi.fn(async () => []) } }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' } }),
}))

import CopilotAppOperator from '../CopilotAppOperator'
import { onTenantChanged, useWorkflowStore } from '../../../stores/workflow-store'
import ptBR from '../../../i18n/locales/pt-BR.json'
import en from '../../../i18n/locales/en.json'

const fluxos = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `wf-${i}`, name: `Fluxo ${i}` }))

/** A entrada dos fluxos no contexto do agente, achada pelo começo da descrição. */
function contextoDosFluxos(): unknown {
  const chave = [...contexts.keys()].find(k => k.startsWith("The user's workflows"))
  expect(chave, 'contexto dos fluxos registrado').toBeTruthy()
  return contexts.get(chave!)
}

let root: Root | null = null
let container: HTMLDivElement

async function monta(rota = '/workflows') {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => { root!.render(h(MemoryRouter, { initialEntries: [rota] }, h(CopilotAppOperator))) })
}

beforeEach(() => {
  vi.clearAllMocks()
  tools.clear()
  contexts.clear()
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = null
  container?.remove()
})

describe('copiloto — total de fluxos (RCHFLW-208)', () => {
  it('com 352 fluxos carregados, o contexto leva total 352 e todos os ids', async () => {
    listMock.mockResolvedValue(fluxos(352))
    onTenantChanged()
    await monta()

    await waitFor(() => expect((contextoDosFluxos() as { total: number }).total).toBe(352))
    expect((contextoDosFluxos() as { workflows: unknown[] }).workflows).toHaveLength(352)
  })

  it('o total acompanha a lista: um fluxo criado e outro apagado', async () => {
    listMock.mockResolvedValue(fluxos(352))
    onTenantChanged()
    await monta()
    await waitFor(() => expect((contextoDosFluxos() as { total: number }).total).toBe(352))

    await act(async () => { useWorkflowStore.setState({ workflows: [...useWorkflowStore.getState().workflows,
      { id: 'wf-novo', name: 'Novo' } as any] }) })
    expect((contextoDosFluxos() as { total: number }).total).toBe(353)
    await act(async () => { useWorkflowStore.setState({ workflows: useWorkflowStore.getState().workflows.slice(1) }) })
    expect((contextoDosFluxos() as { total: number }).total).toBe(352)
  })

  it('a lista falha ao carregar: "não carregado", nunca total 0', async () => {
    listMock.mockRejectedValue(new Error('HTTP 500'))
    onTenantChanged()
    await monta()

    await waitFor(() => expect(useWorkflowStore.getState().workflowsStatus).toBe('failed'))
    expect(contextoDosFluxos()).toMatch(/^not loaded/)
  })

  it('enquanto a lista carrega: "não carregado"', async () => {
    listMock.mockReturnValue(new Promise(() => {}))
    onTenantChanged()
    await monta()

    expect(useWorkflowStore.getState().workflowsStatus).toBe('loading')
    expect(contextoDosFluxos()).toMatch(/^not loaded/)
  })

  it('tenant de fato vazio, já carregado: total 0 é verdade', async () => {
    listMock.mockResolvedValue([])
    onTenantChanged()
    await monta()

    await waitFor(() => expect(contextoDosFluxos()).toEqual({ total: 0, workflows: [] }))
  })

  it('outra ação falha depois (store.error preenchido): o total continua 352', async () => {
    listMock.mockResolvedValue(fluxos(352))
    getMock.mockRejectedValue(Object.assign(new Error('HTTP 404'), { status: 404 }))
    onTenantChanged()
    await monta()
    await waitFor(() => expect((contextoDosFluxos() as { total: number }).total).toBe(352))

    await act(async () => { await useWorkflowStore.getState().fetchWorkflow('wf-x') })

    expect(useWorkflowStore.getState().error).toBeTruthy()
    expect((contextoDosFluxos() as { total: number }).total).toBe(352)
  })

  it('a lista falhou e depois outra ação dá certo (error volta a null): continua "não carregado"', async () => {
    listMock.mockRejectedValue(new Error('HTTP 500'))
    getMock.mockResolvedValue({ id: 'wf-1', name: 'x' })
    onTenantChanged()
    await monta()
    await waitFor(() => expect(useWorkflowStore.getState().workflowsStatus).toBe('failed'))

    await act(async () => { await useWorkflowStore.getState().fetchWorkflow('wf-1') })

    expect(useWorkflowStore.getState().error).toBeNull()
    expect(contextoDosFluxos()).toMatch(/^not loaded/)
  })

  it('troca de tenant com a lista nova pendente: "não carregado", não o total do tenant anterior', async () => {
    listMock.mockResolvedValue(fluxos(352))
    onTenantChanged()
    await monta()
    await waitFor(() => expect((contextoDosFluxos() as { total: number }).total).toBe(352))

    listMock.mockReturnValue(new Promise(() => {}))
    await act(async () => { onTenantChanged() })

    expect(contextoDosFluxos()).toMatch(/^not loaded/)
  })
})

describe('copiloto — total depois de reler e de criar (revisão do RCHFLW-208)', () => {
  it('reler uma lista já carregada não esconde o total; se a releitura falha, fica a lista que a tela mostra', async () => {
    listMock.mockResolvedValue(fluxos(352))
    onTenantChanged()
    await monta()
    await waitFor(() => expect((contextoDosFluxos() as { total: number }).total).toBe(352))

    let falha: (e: Error) => void = () => {}
    listMock.mockReturnValue(new Promise((_, rej) => { falha = rej }))
    let pedido: Promise<void> = Promise.resolve()
    await act(async () => { pedido = useWorkflowStore.getState().fetchWorkflows({ force: true }) })
    expect((contextoDosFluxos() as { total: number }).total).toBe(352)

    await act(async () => { falha(new Error('HTTP 503')); await pedido })
    expect(useWorkflowStore.getState().error).toBe('HTTP 503')
    expect((contextoDosFluxos() as { total: number }).total).toBe(352)
  })

  it('criar um fluxo força a releitura: uma leitura em voo de antes do POST não apaga o fluxo novo', async () => {
    listMock.mockResolvedValue(fluxos(2))
    onTenantChanged()
    await monta()
    await waitFor(() => expect((contextoDosFluxos() as { total: number }).total).toBe(2))

    // Uma leitura lenta, pedida antes do POST, ainda sem o fluxo novo.
    let antiga: (v: unknown) => void = () => {}
    listMock.mockReturnValueOnce(new Promise(res => { antiga = res }))
    await act(async () => { void useWorkflowStore.getState().fetchWorkflows() })
    // O POST e a releitura forçada, que já vê o fluxo novo.
    const { workflowApi } = await import('../../../services/api') as any
    workflowApi.create.mockResolvedValue({ id: 'wf-novo', metadata: { name: 'Novo', description: '', version: '1' },
      steps: [] })
    listMock.mockResolvedValueOnce([...fluxos(2), { id: 'wf-novo', name: 'Novo' }])
    await act(async () => { await useWorkflowStore.getState().createWorkflow({}) })
    await waitFor(() => expect((contextoDosFluxos() as { total: number }).total).toBe(3))

    // A resposta antiga chega depois: não vale mais.
    await act(async () => { antiga(fluxos(2)); await Promise.resolve() })
    expect((contextoDosFluxos() as { total: number }).total).toBe(3)
  })
})

describe('copiloto — não anuncia o que não faz (RCHFLW-221)', () => {
  it('navigateTo e showStatus dizem que abrir página ou mostrar status não é resposta', async () => {
    listMock.mockResolvedValue([])
    onTenantChanged()
    await monta()

    expect(tools.get('navigateTo')!.description).toContain('never announce an action you do not perform')
    expect(tools.get('showStatus')!.description).toContain('A status is not an answer')
  })
})

describe('copiloto — conteúdo de uma base (RCHFLW-221, opção B)', () => {
  it('diz que não lê os documentos e orienta "Ver conteúdo"/"Buscar"; "knowledge" é uma página que ele abre', async () => {
    listMock.mockResolvedValue([])
    onTenantChanged()
    await monta()

    const chave = [...contexts.keys()].find(k => k.startsWith('Knowledge base content'))
    expect(chave).toBeTruthy()
    const texto = contexts.get(chave!) as string
    expect(texto).toContain('You cannot read the documents')
    expect(texto).toContain('Ver conteúdo')
    expect(texto).toContain('Buscar')
    const paginas = [...contexts.keys()].find(k => k.startsWith('Pages you can open with navigateTo'))
    expect(Object.keys(contexts.get(paginas!) as Record<string, string>)).toContain('knowledge')
    expect(tools.get('navigateTo')!.description).toContain('knowledge')
  })
})

describe('"Gerar com IA" — pedido sem processo (RCHFLW-214, item 4)', () => {
  it('o pedido manda perguntar em vez de montar fluxo genérico, nas duas línguas', () => {
    const pt = (ptBR as any).editor.ai.promptTemplate as string
    const eng = (en as any).editor.ai.promptTemplate as string
    expect(pt).toContain('não chame nenhuma ferramenta e não monte um fluxo genérico')
    expect(eng).toContain('do not call any tool and do not build a generic flow')
    // Pedido curto que descreve um processo continua sendo montado.
    expect(pt).toContain('continua sendo montado')
    expect(eng).toContain('is still built')
  })

  it('o resumo não pode dizer que já estava no canvas um nó que o modelo criou', () => {
    expect((ptBR as any).editor.ai.promptTemplate).toContain('sem dizer que já estava no canvas um nó que você criou')
    expect((en as any).editor.ai.promptTemplate).toContain('was already on the canvas')
    expect((ptBR as any).editor.ai.promptTemplate).toContain('{{goal}}')
  })
})
