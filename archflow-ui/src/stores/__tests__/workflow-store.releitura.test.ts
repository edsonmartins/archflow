/**
 * RCHFLW-307 (revisão): a releitura de fundo da lista de fluxos — a do chat do Copilot, que não liga o carregando nem
 * mexe no erro da tela aberta — e o que ela não pode fazer com as leituras das telas.
 *
 * <ul>
 *   <li>Uma leitura comum (uma tela montando, o Ativar da lista) que encontrava uma de fundo em voo a herdava calada: a
 *       falha não ia ao alerta da página, e o carregando não ligava (achado 3).</li>
 *   <li>A releitura do runWorkflow precisa saber se a lista veio: uma falha virava "não há fluxo X, mesmo depois de
 *       reler a lista" (achado 8).</li>
 *   <li>A releitura do runWorkflow (força + fundo) que encontrava uma de fundo em voo virava comum e ligava o carregando
 *       da tela (achado 9).</li>
 * </ul>
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'

const workflowApiMock = vi.hoisted(() => ({
  list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), execute: vi.fn(),
}))
vi.mock('../../services/api', () => ({ workflowApi: workflowApiMock, executionApi: { list: vi.fn() } }))

import { useWorkflowStore, onSessionEnded, onTenantChanged } from '../workflow-store'

const resumo = (id: string) => ({
  id, name: id, description: '', version: '1.0.0', status: 'draft', updatedAt: '', stepCount: 1,
})

function adiado<T>() {
  let resolver!: (v: T) => void
  let rejeitar!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolver = res; rejeitar = rej })
  return { promise, resolver, rejeitar }
}

const ids = () => useWorkflowStore.getState().workflows.map((w) => w.id)

beforeEach(() => {
  vi.clearAllMocks()
  // As respostas "uma vez" que um teste não consumiu não passam para o seguinte.
  workflowApiMock.list.mockReset()
  // Descarta a leitura em voo de um teste anterior (o pedido em voo é do módulo, não do estado).
  onSessionEnded()
  useWorkflowStore.setState({
    workflows: [resumo('wf-antigo')] as never, workflowsStatus: 'loaded', workflowsFetchedAt: 1,
    loading: false, error: null,
  })
})

describe('leitura comum durante uma de fundo (achado 3)', () => {
  it('não herda a de fundo calada: liga o carregando e, se falha, o erro vai ao alerta da página', async () => {
    const deFundo = adiado<unknown[]>()
    workflowApiMock.list.mockReturnValueOnce(deFundo.promise).mockRejectedValueOnce(new Error('HTTP 503'))

    const fundo = useWorkflowStore.getState().fetchWorkflows({ background: true })
    expect(useWorkflowStore.getState().loading).toBe(false)

    // A Fluxos monta (ou o Ativar relê) com a releitura do chat no ar.
    const comum = useWorkflowStore.getState().fetchWorkflows()
    expect(useWorkflowStore.getState().loading).toBe(true)
    await comum

    expect(useWorkflowStore.getState()).toMatchObject({ loading: false, error: 'HTTP 503', workflowsStatus: 'loaded' })

    // A de fundo, de antes, chega depois: não sobrescreve nada.
    deFundo.resolver([resumo('wf-de-antes')])
    await fundo
    expect(ids()).toEqual(['wf-antigo'])
    expect(useWorkflowStore.getState()).toMatchObject({ loading: false, error: 'HTTP 503' })
  })

  it('que dá certo: desliga o carregando e traz a lista', async () => {
    const deFundo = adiado<unknown[]>()
    workflowApiMock.list.mockReturnValueOnce(deFundo.promise).mockResolvedValueOnce([resumo('wf-novo')])

    void useWorkflowStore.getState().fetchWorkflows({ background: true })
    await useWorkflowStore.getState().fetchWorkflows()

    expect(useWorkflowStore.getState()).toMatchObject({ loading: false, error: null, workflowsStatus: 'loaded' })
    expect(ids()).toEqual(['wf-novo'])
    deFundo.resolver([])
  })

  it('duas releituras de fundo seguidas fazem um GET só', async () => {
    const deFundo = adiado<unknown[]>()
    workflowApiMock.list.mockReturnValueOnce(deFundo.promise)

    const a = useWorkflowStore.getState().fetchWorkflows({ background: true })
    const b = useWorkflowStore.getState().fetchWorkflows({ background: true })
    deFundo.resolver([resumo('wf-novo')])

    expect(await a).toBe(true)
    expect(await b).toBe(true)
    expect(workflowApiMock.list).toHaveBeenCalledTimes(1)
  })
})

describe('força + fundo sobre uma de fundo em voo continua de fundo (achado 9)', () => {
  it('não liga o carregando nem apaga o erro de outra ação', async () => {
    useWorkflowStore.setState({ error: 'Falha ao carregar execuções' })
    const deFundo = adiado<unknown[]>()
    workflowApiMock.list.mockReturnValueOnce(deFundo.promise).mockResolvedValueOnce([resumo('wf-novo')])

    void useWorkflowStore.getState().fetchWorkflows({ background: true })
    const relida = useWorkflowStore.getState().fetchWorkflows({ force: true, background: true })
    expect(useWorkflowStore.getState()).toMatchObject({ loading: false, error: 'Falha ao carregar execuções' })

    expect(await relida).toBe(true)
    expect(useWorkflowStore.getState()).toMatchObject({ loading: false, error: 'Falha ao carregar execuções' })
    expect(ids()).toEqual(['wf-novo'])
    deFundo.resolver([])
  })

  it('sobre uma leitura comum em voo é comum: o carregando que ela ligou é desligado por esta', async () => {
    const comum = adiado<unknown[]>()
    workflowApiMock.list.mockReturnValueOnce(comum.promise).mockResolvedValueOnce([resumo('wf-novo')])

    void useWorkflowStore.getState().fetchWorkflows()
    expect(useWorkflowStore.getState().loading).toBe(true)
    await useWorkflowStore.getState().fetchWorkflows({ force: true, background: true })

    expect(useWorkflowStore.getState().loading).toBe(false)
    comum.resolver([])
  })
})

describe('fetchWorkflows diz se a lista veio (achado 8)', () => {
  it('true quando a lista chegou; false quando a leitura falhou (a lista de antes fica)', async () => {
    workflowApiMock.list.mockResolvedValueOnce([resumo('wf-novo')])
    expect(await useWorkflowStore.getState().fetchWorkflows({ force: true, background: true })).toBe(true)

    workflowApiMock.list.mockRejectedValueOnce(new Error('rede'))
    expect(await useWorkflowStore.getState().fetchWorkflows({ force: true, background: true })).toBe(false)
    expect(ids()).toEqual(['wf-novo'])
  })

  it('substituída por uma mais nova, devolve o desfecho da nova — não "falhou" com uma leitura boa no ar', async () => {
    const primeira = adiado<unknown[]>()
    const segunda = adiado<unknown[]>()
    workflowApiMock.list.mockReturnValueOnce(primeira.promise).mockReturnValueOnce(segunda.promise)

    const a = useWorkflowStore.getState().fetchWorkflows({ force: true, background: true })
    const b = useWorkflowStore.getState().fetchWorkflows({ force: true })
    // A resposta da primeira é descartada (é de antes); quem a pediu espera a que a substituiu.
    primeira.resolver([resumo('wf-de-antes')])
    segunda.resolver([resumo('wf-novo')])

    expect(await a).toBe(true)
    expect(await b).toBe(true)
    expect(ids()).toEqual(['wf-novo'])
  })

  it('substituída por uma mais nova que falha: false', async () => {
    const primeira = adiado<unknown[]>()
    const segunda = adiado<unknown[]>()
    workflowApiMock.list.mockReturnValueOnce(primeira.promise).mockReturnValueOnce(segunda.promise)

    const a = useWorkflowStore.getState().fetchWorkflows({ force: true, background: true })
    void useWorkflowStore.getState().fetchWorkflows({ force: true })
    primeira.resolver([resumo('wf-de-antes')])
    segunda.rejeitar(new Error('rede'))

    expect(await a).toBe(false)
  })

  it('a mais nova já tinha chegado quando a antiga volta: true (a lista é de depois do pedido)', async () => {
    const primeira = adiado<unknown[]>()
    workflowApiMock.list.mockReturnValueOnce(primeira.promise).mockResolvedValueOnce([resumo('wf-novo')])

    const a = useWorkflowStore.getState().fetchWorkflows({ force: true, background: true })
    await useWorkflowStore.getState().fetchWorkflows({ force: true })
    primeira.rejeitar(new Error('conexão caiu'))

    expect(await a).toBe(true)
  })

  // Revisão do retrabalho do RCHFLW-307: o substituído seguia a leitura que estivesse no ar antes de olhar se a lista
  // já era de uma mais nova que deu certo — e devolvia o desfecho de uma terceira, que começou depois e falhou. O
  // runWorkflow dizia "não consegui ler a lista" com a lista relida depois do pedido já no store.
  it('a mais nova já chegou e uma terceira está no ar quando a antiga volta: true, sem esperar a terceira', async () => {
    const primeira = adiado<unknown[]>()
    const terceira = adiado<unknown[]>()
    workflowApiMock.list
      .mockReturnValueOnce(primeira.promise)
      .mockResolvedValueOnce([resumo('wf-novo')])
      .mockReturnValueOnce(terceira.promise)

    // A: a releitura do runWorkflow. B: o Ativar da lista, que a substitui e chega.
    const a = useWorkflowStore.getState().fetchWorkflows({ force: true, background: true })
    expect(await useWorkflowStore.getState().fetchWorkflows({ force: true })).toBe(true)
    // C: uma tela montando, sem nada no ar — começa a sua.
    const c = useWorkflowStore.getState().fetchWorkflows()
    let desfechoDeA: boolean | undefined
    void a.then((v) => { desfechoDeA = v })

    // O GET de A volta com C ainda no ar.
    primeira.resolver([resumo('wf-de-antes')])
    await new Promise((r) => setTimeout(r, 0))
    expect(desfechoDeA).toBe(true)

    terceira.rejeitar(new Error('HTTP 503'))
    expect(await c).toBe(false)
    expect(await a).toBe(true)
    expect(ids()).toEqual(['wf-novo'])
  })

  it('troca de tenant no meio: false (a lista que chegou é do tenant anterior)', async () => {
    const antiga = adiado<unknown[]>()
    workflowApiMock.list.mockReturnValueOnce(antiga.promise).mockResolvedValue([resumo('wf-do-b')])

    const a = useWorkflowStore.getState().fetchWorkflows({ force: true, background: true })
    onTenantChanged()
    antiga.resolver([resumo('wf-do-a')])

    expect(await a).toBe(false)
  })
})
