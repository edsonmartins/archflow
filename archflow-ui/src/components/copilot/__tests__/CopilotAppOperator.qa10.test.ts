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

/**
 * Monta com a lista ainda carregando (F5) e só depois a carrega: é o handler da montagem que vai ser chamado. A
 * releitura dá certo e não traz nada novo (`true`: a lista veio); o teste que precisa de outra troca o dublê.
 */
async function mountThenLoad() {
  useWorkflowStore.setState({
    workflowsStatus: 'loading', workflows: [], fetchWorkflows: vi.fn(async () => true) as never,
  })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => { root!.render(h(MemoryRouter, { initialEntries: ['/workflows'] }, h(CopilotAppOperator))) })
  await act(async () => { useWorkflowStore.setState({ workflowsStatus: 'loaded', workflows: FLUXOS as never }) })
}

/**
 * A releitura que o handler pede (sempre com opções). A chamada sem opções é a da montagem do operador (o efeito que
 * lê a lista): não muda nada, para o teste ver o que o handler decide.
 */
const releitura = (impl: (opts: object) => Promise<boolean>) =>
  vi.fn(async (opts?: object) => (opts ? impl(opts) : true))

/** Monta com a lista num estado que não é "carregada" e a deixa assim. */
async function mountWithList(workflowsStatus: 'failed' | 'idle' | 'loading', reler: ReturnType<typeof vi.fn>) {
  useWorkflowStore.setState({ workflowsStatus, workflows: [], fetchWorkflows: reler as never })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => { root!.render(h(MemoryRouter, { initialEntries: ['/workflows'] }, h(CopilotAppOperator))) })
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
    const reler = vi.fn(async () => { useWorkflowStore.setState({ workflows: [...FLUXOS, novo] as never }); return true })
    useWorkflowStore.setState({ fetchWorkflows: reler as never })
    workflowApiMock.get.mockResolvedValue({ ...entradaSaida, id: 'wf-7c0ffee1', steps: [entradaSaida.steps[1]] })
    post.mockResolvedValue({ executionId: 'exec-3', status: 'RUNNING' })

    expect(await run({ workflowId: 'qa10-outra-aba' })).toMatchObject({ ok: true, executionId: 'exec-3' })
    // De fundo (RCHFLW-307, achado 9): a releitura do chat não liga o carregando nem apaga o erro da tela aberta.
    expect(reler).toHaveBeenCalledWith({ force: true, background: true })
    expect(post).toHaveBeenCalledWith('/workflows/wf-7c0ffee1/execute', {})
  })

  it('nem a lista relida o tem: "não há fluxo", sem chamar a API', async () => {
    await mountThenLoad()
    const reler = useWorkflowStore.getState().fetchWorkflows

    const r = await run({ workflowId: 'wf-demo-001' }) as { ok: boolean; error: string }

    expect(reler).toHaveBeenCalledWith({ force: true, background: true })
    expect(r.error).toContain('there is no workflow "wf-demo-001"')
    expect(workflowApiMock.get).not.toHaveBeenCalled()
    expect(post).not.toHaveBeenCalled()
  })
})

/**
 * RCHFLW-307 (revisão): a recusa "não há fluxo X, mesmo depois de reler a lista" só vale quando a lista foi relida. Uma
 * releitura que falhou (rede, 500, sessão) virava a afirmação de que o fluxo não existe (achado 8); e, com a lista que
 * não carregou no F5, o nome ia à API como id e voltava "Not Found" (achado 7). Sem lista, a recusa diz que a lista
 * não pôde ser lida — e manda não afirmar que o fluxo não existe.
 */
describe('runWorkflow sem conseguir ler a lista não diz que o fluxo não existe (RCHFLW-307)', () => {
  /** A recusa de "não consegui ler a lista", sem chamar a API e sem inventar o nome. */
  function esperaRecusaDeLeitura(r: Record<string, unknown>, ref: string) {
    expect(r.ok).toBe(false)
    expect(r.error).toContain('could not be read')
    expect(r.error).toContain('do not say that it does not exist')
    expect(r.error).not.toContain('there is no workflow')
    expect(r.error).not.toContain('even after re-reading')
    expect(r).not.toHaveProperty('workflowName')
    expect(workflowApiMock.get).not.toHaveBeenCalled()
    expect(post).not.toHaveBeenCalled()
    // O toast é o da falha de leitura, não o "Não há fluxo X na sua lista".
    expect(show).toHaveBeenCalledWith(expect.objectContaining({
      color: 'red', title: 'copilot.tools.runFailed',
      message: `copilot.tools.runListUnavailable {"workflowId":"${ref}"}`,
    }))
    expect(show).not.toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringContaining('copilot.tools.runUnknown'),
    }))
  }

  it('lista carregada, nome fora dela e a releitura falhou: "não consegui reler", não "não existe" (achado 8)', async () => {
    await mountThenLoad()
    const reler = vi.fn(async () => false)
    useWorkflowStore.setState({ fetchWorkflows: reler as never })

    const r = await run({ workflowId: 'Campanha Natal' }) as Record<string, unknown>

    expect(reler).toHaveBeenCalledWith({ force: true, background: true })
    esperaRecusaDeLeitura(r, 'Campanha Natal')
  })

  for (const status of ['failed', 'idle'] as const) {
    it(`lista "${status}": relê antes de decidir e roda o fluxo que chegou nela (achado 7)`, async () => {
      const novo = { id: 'wf-a7e0d1c3', name: 'Atendimento', stepCount: 1 }
      const reler = releitura(async () => {
        useWorkflowStore.setState({ workflowsStatus: 'loaded', workflows: [...FLUXOS, novo] as never })
        return true
      })
      await mountWithList(status, reler)
      workflowApiMock.get.mockResolvedValue({ ...entradaSaida, id: 'wf-a7e0d1c3', steps: [entradaSaida.steps[1]] })
      post.mockResolvedValue({ executionId: 'exec-9', status: 'RUNNING' })

      expect(await run({ workflowId: 'Atendimento' })).toEqual({
        ok: true, workflowId: 'wf-a7e0d1c3', workflowName: 'Atendimento', executionId: 'exec-9', status: 'RUNNING',
      })
      expect(reler).toHaveBeenCalledWith({ force: true, background: true })
      expect(post).toHaveBeenCalledWith('/workflows/wf-a7e0d1c3/execute', {})
    })

    it(`lista "${status}" e a releitura falhou: recusa sem mandar o nome como id à API (achado 7)`, async () => {
      const reler = vi.fn(async () => false)
      await mountWithList(status, reler)

      const r = await run({ workflowId: 'Atendimento' }) as Record<string, unknown>

      expect(reler).toHaveBeenCalledWith({ force: true, background: true })
      esperaRecusaDeLeitura(r, 'Atendimento')
    })
  }

  // Sem lista, nada distingue um id de um nome ("01599cb5" é id; "wf-demo-001" também): o id não vai à API às cegas.
  it('lista "failed", um id e a releitura falhou: a mesma recusa', async () => {
    const reler = vi.fn(async () => false)
    await mountWithList('failed', reler)

    esperaRecusaDeLeitura(await run({ workflowId: 'wf-79304824' }) as Record<string, unknown>, 'wf-79304824')
  })

  it('lista carregando: espera essa leitura (não pede outra) e decide pela lista que chegou', async () => {
    const reler = releitura(async () => {
      useWorkflowStore.setState({ workflowsStatus: 'loaded', workflows: FLUXOS as never })
      return true
    })
    await mountWithList('loading', reler)
    workflowApiMock.get.mockResolvedValue({ ...entradaSaida, id: 'wf-01599cb5', steps: [entradaSaida.steps[1]] })
    post.mockResolvedValue({ executionId: 'exec-10', status: 'RUNNING' })

    expect(await run({ workflowId: 'qa10-g7a-copilot-CP2-simples' })).toMatchObject({
      ok: true, workflowId: 'wf-01599cb5', workflowName: 'qa10-g7a-copilot-CP2-simples',
    })
    expect(reler).toHaveBeenCalledWith({ background: true })
  })

  it('fluxo que está na lista: não relê', async () => {
    await mountThenLoad()
    const reler = vi.mocked(useWorkflowStore.getState().fetchWorkflows)
    reler.mockClear()
    workflowApiMock.get.mockResolvedValue({ ...entradaSaida, id: 'wf-01599cb5', steps: [entradaSaida.steps[1]] })
    post.mockResolvedValue({ executionId: 'exec-11', status: 'RUNNING' })

    expect(await run({ workflowId: 'wf-01599cb5' })).toMatchObject({ ok: true })
    expect(reler).not.toHaveBeenCalled()
  })
})

/**
 * RCHFLW-307: pedido "qa10 copilot realmente vazio" (criado em outra aba, fora da lista do contexto), o modelo rodou
 * wf-6f80e46b ("qa10-g7a-copilot-CP2-vazio") e disse que era o pedido — o resultado só trazia o executionId, e o modelo
 * o atribuía ao nome que o usuário disse. O resultado diz qual fluxo a ferramenta resolveu; a descrição manda chamar
 * com o nome mesmo fora da lista, em vez de escolher um parecido ou dizer que não existe.
 */
describe('runWorkflow diz qual fluxo resolveu e não troca por um parecido (RCHFLW-307)', () => {
  const novo = { id: 'wf-79304824', name: 'qa10 copilot realmente vazio', stepCount: 0 }
  /** Montado e salvo depois de criado: o documento tem passo, e não lê a entrada. */
  const montado = { ...entradaSaida, id: 'wf-79304824', steps: [entradaSaida.steps[1]] }

  it('pelo nome de um fluxo criado em outra aba: roda esse, e o resultado traz o id e o nome dele', async () => {
    await mountThenLoad()
    const reler = vi.fn(async () => { useWorkflowStore.setState({ workflows: [...FLUXOS, novo] as never }); return true })
    useWorkflowStore.setState({ fetchWorkflows: reler as never })
    workflowApiMock.get.mockResolvedValue(montado)
    post.mockResolvedValue({ executionId: 'exec-7', status: 'RUNNING' })

    expect(await run({ workflowId: 'qa10 copilot realmente vazio' })).toEqual({
      ok: true, workflowId: 'wf-79304824', workflowName: 'qa10 copilot realmente vazio',
      executionId: 'exec-7', status: 'RUNNING',
    })
  })

  it('o modelo passou o id do parecido: a recusa diz o nome real do fluxo, não o pedido', async () => {
    await mountThenLoad()
    workflowApiMock.get.mockResolvedValue({ ...entradaSaida, id: 'wf-5e1f0a11', steps: [] })

    expect(await run({ workflowId: 'wf-5e1f0a11' })).toMatchObject({
      ok: false, workflowId: 'wf-5e1f0a11', workflowName: 'qa10-g7a-copilot-CP2-vazio',
    })
  })

  it('entrada pedida, execução impedida e erro da API também dizem qual fluxo era', async () => {
    await mountThenLoad()
    const esperado = { ok: false, workflowId: 'wf-a9ad2c93', workflowName: 'qa10-g7a-copilot-entrada-saida' }

    workflowApiMock.get.mockResolvedValue(entradaSaida)
    expect(await run({ workflowId: 'a9ad2c93' })).toMatchObject(esperado)

    workflowApiMock.get.mockResolvedValue({ ...entradaSaida, steps: [
      { id: 'cond', type: 'condition', componentId: 'condition', label: 'Confere', configuration: {}, connections: [] },
    ] })
    expect(await run({ workflowId: 'wf-a9ad2c93', input: 'oi' })).toMatchObject(esperado)

    workflowApiMock.get.mockResolvedValue(entradaSaida)
    post.mockRejectedValue(new ApiError(500, 'boom'))
    expect(await run({ workflowId: 'wf-a9ad2c93', input: 'oi' })).toMatchObject(esperado)
  })

  it('nem a lista relida tem o nome: a recusa não manda escolher outro da lista', async () => {
    await mountThenLoad()

    const r = await run({ workflowId: 'qa10 copilot realmente vazio' }) as Record<string, unknown>

    expect(r.ok).toBe(false)
    expect(r.error).toContain('there is no workflow "qa10 copilot realmente vazio"')
    expect(r.error).not.toContain('use an id from the context')
    expect(r.error).toContain('similar name')
    expect(r).not.toHaveProperty('workflowName')
    expect(post).not.toHaveBeenCalled()
  })

  // Na 1ª leva, sem a lista o id ia à API como veio. A revisão (achado 7) trocou: sem lista nada distingue um id de um
  // nome, e o nome ia à API como id e voltava "Not Found". A lista é relida, e só ela diz qual fluxo é; sem relê-la, a
  // recusa de leitura (describe "sem conseguir ler a lista", abaixo).
  it('sem a lista (falhou), o id roda depois de relida a lista, e o resultado traz o nome que ela tem', async () => {
    const reler = releitura(async () => {
      useWorkflowStore.setState({ workflowsStatus: 'loaded', workflows: [...FLUXOS, novo] as never })
      return true
    })
    await mountWithList('failed', reler)
    workflowApiMock.get.mockResolvedValue(montado)
    post.mockResolvedValue({ executionId: 'exec-8', status: 'RUNNING' })

    expect(await run({ workflowId: 'wf-79304824' })).toEqual({
      ok: true, workflowId: 'wf-79304824', workflowName: 'qa10 copilot realmente vazio',
      executionId: 'exec-8', status: 'RUNNING',
    })
  })

  it('a descrição manda chamar com o nome fora da lista, nunca um parecido, e citar o workflowName', () => {
    return mountThenLoad().then(() => {
      const tool = tools.get('runWorkflow') as unknown as {
        description: string; parameters: { shape: { workflowId: { description?: string } } }
      }
      expect(tool.description).toContain('call this tool anyway with the name exactly as the user said it')
      expect(tool.description).toContain('a similar name is another flow')
      expect(tool.description).toContain('workflowName')
      expect(tool.parameters.shape.workflowId.description).toContain('or its name exactly as the user said it')
    })
  })

  // Achado 10 da revisão: "quando o usuário nomeia um fluxo fora da lista, chame a ferramenta" valia também para uma
  // pergunta ("tenho um fluxo Cobrança?"), e a única ferramenta que relê a lista é a que executa — perguntar rodava o
  // fluxo recém-criado.
  it('a regra de chamar fora da lista é só para pedido de execução; pergunta de existência se responde pela lista', () => {
    return mountThenLoad().then(() => {
      const { description } = tools.get('runWorkflow') as unknown as { description: string }
      expect(description).toContain('Only for a request to RUN a flow')
      expect(description).toContain('when the user asks to run a flow that has no exact match in the list, call this '
        + 'tool anyway')
      expect(description).not.toContain('when the user names a flow')
      expect(description).toContain('is answered from the list and never with this tool')
      expect(description).toContain('a flow created moments ago may be missing from it')
    })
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
