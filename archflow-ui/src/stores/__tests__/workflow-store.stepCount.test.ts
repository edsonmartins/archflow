/**
 * RCHFLW-307: o `stepCount` da lista de fluxos é o que o Copilot recebe no contexto (e o que o card da lista mostra).
 * O Salvar do editor (updateWorkflow) só trocava nome e updatedAt: o fluxo criado vazio, montado e salvo seguia com
 * "0 passos" na lista até alguém relê-la. A contagem é a do servidor (SpringWorkflowCrudController.toSummary): os
 * passos do documento gravado, sem as anotações do canvas.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'

const workflowApiMock = vi.hoisted(() => ({
  list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), execute: vi.fn(),
}))
vi.mock('../../services/api', () => ({ workflowApi: workflowApiMock, executionApi: { list: vi.fn() } }))

import { useWorkflowStore } from '../workflow-store'

const resumo = (id: string, name: string, stepCount: number) => ({
  id, name, description: '', version: '1.0.0', status: 'draft', updatedAt: '', stepCount,
})

const passo = (id: string, componentId: string, type = componentId.toUpperCase()) =>
  ({ id, type, componentId, label: id, configuration: {}, connections: [] })

/** Entrada → Saída, com uma nota adesiva ao lado: 2 passos (a nota não executa). */
const documento = (id: string, name: string) => ({
  id, metadata: { name, description: '', version: '1.0.0', category: '', tags: [] }, configuration: {},
  updatedAt: '2026-12-04T10:00:00Z',
  steps: [passo('entrada', 'input'), passo('saida', 'output'), passo('nota', 'sticky-note')],
})

beforeEach(() => {
  vi.clearAllMocks()
  useWorkflowStore.setState({
    workflows: [resumo('wf-1', 'Criado pelo chat', 0), resumo('wf-2', 'Outro', 5)] as never,
    workflowsStatus: 'idle', currentWorkflow: null, loading: false, saving: false, error: null,
  })
})

describe('stepCount da lista segue o documento gravado (RCHFLW-307)', () => {
  it('Salvar (updateWorkflow): a entrada do fluxo passa a ter os passos salvos, sem as anotações', async () => {
    workflowApiMock.update.mockResolvedValue(documento('wf-1', 'Montado'))

    await useWorkflowStore.getState().updateWorkflow('wf-1', {} as never)

    const [salvo, outro] = useWorkflowStore.getState().workflows
    expect(salvo).toMatchObject({ id: 'wf-1', name: 'Montado', stepCount: 2 })
    expect(outro).toMatchObject({ id: 'wf-2', stepCount: 5 })
  })

  it('criar (createWorkflow): a nota adesiva não conta como passo, como na lista do servidor', async () => {
    workflowApiMock.create.mockResolvedValue(documento('wf-3', 'Novo'))

    await useWorkflowStore.getState().createWorkflow({} as never)

    expect(useWorkflowStore.getState().workflows.find(w => w.id === 'wf-3')).toMatchObject({ stepCount: 2 })
  })

  // O Salvar YAML grava por outro caminho e recarrega o documento pelo fetchWorkflow.
  it('reler o documento: a entrada da lista segue o nome e os passos lidos', async () => {
    workflowApiMock.get.mockResolvedValue(documento('wf-1', 'Editado no YAML'))

    expect(await useWorkflowStore.getState().fetchWorkflow('wf-1')).toEqual({ ok: true })

    expect(useWorkflowStore.getState().workflows[0]).toMatchObject({ name: 'Editado no YAML', stepCount: 2 })
    expect(useWorkflowStore.getState().workflows[1]).toMatchObject({ name: 'Outro', stepCount: 5 })
  })

  it('reler um fluxo que não está na lista não o acrescenta (a lista é a do servidor)', async () => {
    workflowApiMock.get.mockResolvedValue(documento('wf-9', 'Fora da lista'))

    await useWorkflowStore.getState().fetchWorkflow('wf-9')

    expect(useWorkflowStore.getState().workflows.map(w => w.id)).toEqual(['wf-1', 'wf-2'])
  })
})

describe('idade da lista (RCHFLW-307)', () => {
  it('fetchWorkflows anota quando a lista chegou; a falha não', async () => {
    useWorkflowStore.setState({ workflowsFetchedAt: null })
    workflowApiMock.list.mockRejectedValueOnce(new Error('rede'))
    await useWorkflowStore.getState().fetchWorkflows({ force: true })
    expect(useWorkflowStore.getState().workflowsFetchedAt).toBeNull()

    workflowApiMock.list.mockResolvedValueOnce([])
    const antes = Date.now()
    await useWorkflowStore.getState().fetchWorkflows({ force: true })
    expect(useWorkflowStore.getState().workflowsFetchedAt).toBeGreaterThanOrEqual(antes)
  })

  // O chat relê a lista de fundo (ao abrir e na primeira tecla), de qualquer página: o `loading`/`error` do store
  // inteiro são o que a Execuções e a Fluxos mostram. Ligar o loading trocava a tabela vazia por esqueleto; zerar o
  // error apagava "falha ao carregar execuções" e deixava "nenhuma execução" no lugar.
  it('releitura de fundo de lista carregada não liga o loading nem mexe no erro do store inteiro', async () => {
    useWorkflowStore.setState({
      workflowsStatus: 'loaded', workflowsFetchedAt: 1, loading: false, error: 'Falha ao carregar execuções',
    })
    let chegar!: (v: unknown[]) => void
    workflowApiMock.list.mockReturnValueOnce(new Promise((r) => { chegar = r }))

    const relendo = useWorkflowStore.getState().fetchWorkflows({ background: true })
    expect(useWorkflowStore.getState()).toMatchObject({ loading: false, error: 'Falha ao carregar execuções' })
    chegar([resumo('wf-novo', 'Novo', 1)])
    await relendo

    expect(useWorkflowStore.getState()).toMatchObject({
      loading: false, error: 'Falha ao carregar execuções', workflowsStatus: 'loaded',
    })
    expect(useWorkflowStore.getState().workflows.map(w => w.id)).toEqual(['wf-novo'])
    expect(useWorkflowStore.getState().workflowsFetchedAt).toBeGreaterThan(1)

    // A falha também é calada: a lista que já havia segue valendo, e o erro de outra ação continua.
    workflowApiMock.list.mockRejectedValueOnce(new Error('rede'))
    await useWorkflowStore.getState().fetchWorkflows({ background: true })
    expect(useWorkflowStore.getState()).toMatchObject({
      loading: false, error: 'Falha ao carregar execuções', workflowsStatus: 'loaded',
    })
    expect(useWorkflowStore.getState().workflows.map(w => w.id)).toEqual(['wf-novo'])
  })
})
