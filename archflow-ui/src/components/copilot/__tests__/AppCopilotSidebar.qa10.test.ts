/**
 * Reteste da QA8 na QA10 (RCHFLW-284), no chat lateral do Copilot:
 *
 * <ul>
 *   <li>CP-01: com a lista de fluxos carregando, o modelo respondia "Você tem 0 fluxos" (1 vez em 3), apesar da regra
 *       "not loaded" no contexto. A caixa de mensagem não envia enquanto a lista carrega.</li>
 *   <li>CP-08: a resposta mostrava "…página de Fluxos / Workflows [blocked]…": o link relativo solto que o modelo
 *       escreve é bloqueado pelo sanitizador do Markdown. Esses links viram só o texto.</li>
 * </ul>
 *
 * <p>E o RCHFLW-307: a lista do contexto fica fresca sem segurar o envio — relida de fundo quando o chat abre e na
 * primeira tecla de uma mensagem.</p>
 *
 * <p>A biblioteca é um dublê (o índice do v2 importa um .css que o Node do vitest não carrega): o que se prova é o que o
 * app entrega a ela nos slots {@code input} e {@code messageView}.</p>
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { entrarComo } from '../../../lib/__tests__/papeisDeTeste'
import { createElement as h, act, type ComponentType } from 'react'
import { createRoot, type Root } from 'react-dom/client'

const lib = vi.hoisted(() => ({
  sidebar: [] as Record<string, unknown>[],
  input: [] as Record<string, unknown>[],
  markdown: [] as Record<string, unknown>[],
  /** A configuração do chat que a barra provê: `isModalOpen` é a barra aberta. */
  config: { isModalOpen: false } as { isModalOpen: boolean },
}))

vi.mock('@copilotkit/react-core/v2', () => ({
  useCopilotChatConfiguration: () => lib.config,
  CopilotSidebar: (props: Record<string, unknown>) => { lib.sidebar.push(props); return null },
  CopilotModalHeader: Object.assign(() => null, { Title: () => null, CloseButton: () => null, DrawerLauncher: () => null }),
  CopilotChatInput: (props: Record<string, unknown>) => { lib.input.push(props); return null },
  CopilotChatAssistantMessage: {
    MarkdownRenderer: (props: Record<string, unknown>) => { lib.markdown.push(props); return null },
  },
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' } }),
}))

import AppCopilotSidebar, { withoutBlockedChatLinks } from '../AppCopilotSidebar'
import { useWorkflowStore } from '../../../stores/workflow-store'

const roots: Root[] = []
const containers: HTMLElement[] = []

async function mount(element: ReturnType<typeof h>) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  containers.push(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () => { root.render(element) })
}

/** O slot que o app entrega à barra, renderizado como a biblioteca faria. */
async function slot<P>(pick: (props: Record<string, unknown>) => unknown, props: P) {
  await mount(h(AppCopilotSidebar))
  const component = pick(lib.sidebar.at(-1)!) as ComponentType<P>
  expect(component, 'slot entregue à barra').toBeTypeOf('function')
  await mount(h(component as ComponentType<object>, props as object))
}

/**
 * O slot da caixa numa raiz própria. `render` o renderiza de novo com outras props, como a biblioteca faz a cada
 * tecla (value) e quando a barra abre (isModalOpen da configuração).
 */
async function caixa(props: Record<string, unknown>) {
  await mount(h(AppCopilotSidebar))
  const Input = lib.sidebar.at(-1)!.input as ComponentType<object>
  const container = document.createElement('div')
  document.body.appendChild(container)
  containers.push(container)
  const root = createRoot(container)
  roots.push(root)
  const render = (p: Record<string, unknown>) => act(async () => { root.render(h(Input, p)) })
  await render(props)
  return render
}

beforeEach(() => {
  entrarComo('ADMIN')
  lib.sidebar = []; lib.input = []; lib.markdown = []
  lib.config = { isModalOpen: false }
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(async () => {
  vi.useRealTimers()
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  for (const c of containers.splice(0)) c.remove()
})

describe('caixa de mensagem com a lista de fluxos carregando (RCHFLW-284 CP-01)', () => {
  it('não envia enquanto carrega e diz por quê; com a lista carregada, envia', async () => {
    useWorkflowStore.setState({ workflowsStatus: 'loading', workflows: [] })
    const onSubmitMessage = vi.fn()

    await slot(p => p.input, { onSubmitMessage, isRunning: false })

    expect(lib.input.at(-1)!.onSubmitMessage).toBeUndefined()
    expect(lib.input.at(-1)!.textArea).toEqual({ placeholder: 'copilot.chat.waitingWorkflows' })

    await act(async () => {
      useWorkflowStore.setState({ workflowsStatus: 'loaded', workflows: [], workflowsFetchedAt: Date.now() })
    })

    expect(lib.input.at(-1)!.textArea).toBeUndefined()
    // O envio da própria biblioteca, sem embrulho (RCHFLW-307): a mensagem nunca espera a releitura da lista.
    expect(lib.input.at(-1)!.onSubmitMessage).toBe(onSubmitMessage)
  })

  // Revisão do RCHFLW-284: na biblioteca, Enter com o agente rodando e sem onSubmitMessage chama onStop — a execução
  // (o copiloto montando um fluxo) era abortada. Rodando, a caixa fica como sempre: o Enter com texto enfileira.
  it('com o agente rodando, a caixa não muda: Enter enfileira a mensagem, não para a execução', async () => {
    useWorkflowStore.setState({ workflowsStatus: 'loading', workflows: [] })
    const onSubmitMessage = vi.fn()
    const onStop = vi.fn()

    await slot(p => p.input, { onSubmitMessage, onStop, isRunning: true })

    expect(lib.input.at(-1)!.onSubmitMessage).toBe(onSubmitMessage)
    expect(lib.input.at(-1)!.onStop).toBe(onStop)
    expect(lib.input.at(-1)!.textArea).toBeUndefined()
  })

  it('lista que falhou não trava o chat (nada vai carregar sozinho)', async () => {
    useWorkflowStore.setState({ workflowsStatus: 'failed', workflows: [] })
    const onSubmitMessage = vi.fn()

    await slot(p => p.input, { onSubmitMessage })

    expect(lib.input.at(-1)!.onSubmitMessage).toBe(onSubmitMessage)
  })

  it('o slot tem identidade estável (um novo remontaria a caixa e perderia o texto)', async () => {
    await mount(h(AppCopilotSidebar))
    await mount(h(AppCopilotSidebar))
    expect(lib.sidebar[0].input).toBe(lib.sidebar[1].input)
    expect(lib.sidebar[0].messageView).toBe(lib.sidebar[1].messageView)
  })
})

/**
 * RCHFLW-307: o modelo decide pela lista de fluxos do contexto, que só era relida quando uma tela pedia (Fluxos, Início,
 * Execuções, F5). Com o chat já aberto, um fluxo criado em outra aba, por outra pessoa ou pela API não estava nela.
 *
 * <p>A 1ª correção relia a lista no envio e segurava a mensagem até o GET voltar. A revisão achou o preço: com o GET
 * travado a mensagem sumia da caixa e não saía; duas mensagens soltas pelo mesmo GET viravam dois runs do agente; o
 * rascunho digitado no meio era apagado; e a mensagem presa saía depois do logout ou da troca de tenant. Agora o envio
 * nunca espera: a lista é relida de fundo quando o chat abre e na primeira tecla de uma mensagem, e o runWorkflow
 * continua relendo antes de recusar um nome que não conhece.</p>
 */
describe('a lista do contexto fica fresca sem segurar o envio (RCHFLW-307)', () => {
  /** Lida há um minuto: velha para o contexto do Copilot. */
  const VELHA = () => Date.now() - 60_000
  /** O GET /workflows que fica parado (servidor ou proxy segurando a conexão). */
  const travado = () => vi.fn(() => new Promise<boolean>(() => { /* nunca volta */ }))

  it('com a releitura travada, as mensagens saem na hora e na ordem: a caixa tem o envio da biblioteca', async () => {
    const reler = travado()
    useWorkflowStore.setState({
      workflowsStatus: 'loaded', workflows: [], workflowsFetchedAt: VELHA(), fetchWorkflows: reler as never,
    })
    const enviadas: string[] = []
    const onSubmitMessage = vi.fn((texto: string) => { enviadas.push(texto) })

    const render = await caixa({ onSubmitMessage, isRunning: false, value: '' })
    // A releitura de fundo começa (primeira tecla) e não volta.
    await render({ onSubmitMessage, isRunning: false, value: 'r' })
    expect(reler).toHaveBeenCalledWith({ background: true })

    // Sem embrulho: nada entre o Enter e a mensagem entrar na conversa — nem GET a esperar, nem mensagem que sai
    // depois (fora de ordem, em dobro, sobre o rascunho seguinte, ou já com outra sessão ou tenant).
    expect(lib.input.at(-1)!.onSubmitMessage).toBe(onSubmitMessage)
    const enviar = lib.input.at(-1)!.onSubmitMessage as (texto: string) => void
    enviar('rode o fluxo X')
    enviar('e depois o Y')
    expect(enviadas).toEqual(['rode o fluxo X', 'e depois o Y'])
  })

  it('abrir o chat com a lista velha a relê de fundo, sem esperar; fechado, não', async () => {
    const reler = travado()
    useWorkflowStore.setState({
      workflowsStatus: 'loaded', workflows: [], workflowsFetchedAt: VELHA(), fetchWorkflows: reler as never,
    })
    const onSubmitMessage = vi.fn()

    // A barra monta a caixa fechada (defaultOpen false): montar não é abrir.
    const render = await caixa({ onSubmitMessage, isRunning: false, value: '' })
    expect(reler).not.toHaveBeenCalled()

    lib.config = { isModalOpen: true }
    await render({ onSubmitMessage, isRunning: false, value: '' })
    expect(reler).toHaveBeenCalledTimes(1)
    expect(reler).toHaveBeenCalledWith({ background: true })

    // Outra renderização com o chat aberto não é outra abertura.
    await render({ onSubmitMessage, isRunning: false, value: '' })
    expect(reler).toHaveBeenCalledTimes(1)
  })

  it('lista lida há pouco: abrir e digitar não releem (o limite evita um GET a cada mensagem)', async () => {
    const reler = travado()
    useWorkflowStore.setState({
      workflowsStatus: 'loaded', workflows: [], workflowsFetchedAt: Date.now() - 2_000, fetchWorkflows: reler as never,
    })
    lib.config = { isModalOpen: true }
    const onSubmitMessage = vi.fn()

    const render = await caixa({ onSubmitMessage, isRunning: false, value: '' })
    await render({ onSubmitMessage, isRunning: false, value: 'e agora?' })

    expect(reler).not.toHaveBeenCalled()
  })

  // Achado 5 da revisão: com o agente rodando, a mensagem enfileirada sai depois do run com a lista de antes dele.
  it('primeira tecla com o agente rodando também relê, e a caixa segue com o envio e o parar da biblioteca', async () => {
    const reler = travado()
    useWorkflowStore.setState({
      workflowsStatus: 'loaded', workflows: [], workflowsFetchedAt: VELHA(), fetchWorkflows: reler as never,
    })
    const onSubmitMessage = vi.fn()
    const onStop = vi.fn()

    const render = await caixa({ onSubmitMessage, onStop, isRunning: true, value: '' })
    expect(reler).not.toHaveBeenCalled()

    await render({ onSubmitMessage, onStop, isRunning: true, value: 'r' })
    expect(reler).toHaveBeenCalledTimes(1)
    expect(reler).toHaveBeenCalledWith({ background: true })
    // RCHFLW-284: rodando, o onSubmitMessage nunca fica undefined (Enter sem ele chamaria onStop).
    expect(lib.input.at(-1)!.onSubmitMessage).toBe(onSubmitMessage)
    expect(lib.input.at(-1)!.onStop).toBe(onStop)

    // As teclas seguintes da mesma mensagem não pedem de novo.
    await render({ onSubmitMessage, onStop, isRunning: true, value: 'ro' })
    await render({ onSubmitMessage, onStop, isRunning: true, value: 'rod' })
    expect(reler).toHaveBeenCalledTimes(1)
  })

  it('lista que não carregou (falhou, nunca lida): abrir e digitar não a releem de fundo', async () => {
    for (const workflowsStatus of ['failed', 'idle'] as const) {
      const reler = travado()
      useWorkflowStore.setState({ workflowsStatus, workflows: [], workflowsFetchedAt: null, fetchWorkflows: reler as never })
      lib.config = { isModalOpen: true }
      const onSubmitMessage = vi.fn()

      // Sem lista, a leitura não é de fundo: ligaria o carregando da tela e desligaria a caixa no meio da digitação.
      const render = await caixa({ onSubmitMessage, isRunning: false, value: '' })
      await render({ onSubmitMessage, isRunning: false, value: 'r' })

      expect(reler, workflowsStatus).not.toHaveBeenCalled()
      expect(lib.input.at(-1)!.onSubmitMessage, workflowsStatus).toBe(onSubmitMessage)
    }
  })

  it('a releitura que falha não vira um GET por mensagem: espera o limite para tentar de novo', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const reler = vi.fn(async () => false)
    useWorkflowStore.setState({
      workflowsStatus: 'loaded', workflows: [], workflowsFetchedAt: VELHA(), fetchWorkflows: reler as never,
    })
    lib.config = { isModalOpen: true }
    const onSubmitMessage = vi.fn()

    // Abrir relê, e a leitura falha: a idade da lista não anda.
    const render = await caixa({ onSubmitMessage, isRunning: false, value: '' })
    expect(reler).toHaveBeenCalledTimes(1)

    // Mensagens seguidas logo depois não repetem o GET que acabou de falhar.
    await render({ onSubmitMessage, isRunning: false, value: 'a' })
    await render({ onSubmitMessage, isRunning: false, value: '' })
    await render({ onSubmitMessage, isRunning: false, value: 'b' })
    expect(reler).toHaveBeenCalledTimes(1)

    // Passado o limite, a próxima mensagem tenta de novo.
    vi.setSystemTime(Date.now() + 16_000)
    await render({ onSubmitMessage, isRunning: false, value: '' })
    await render({ onSubmitMessage, isRunning: false, value: 'c' })
    expect(reler).toHaveBeenCalledTimes(2)
  })

  it('a releitura que rejeita não escapa como erro não tratado', async () => {
    const reler = vi.fn(async () => { throw new Error('rede') })
    useWorkflowStore.setState({
      workflowsStatus: 'loaded', workflows: [], workflowsFetchedAt: VELHA(), fetchWorkflows: reler as never,
    })
    lib.config = { isModalOpen: true }
    const naoTratado = vi.fn()
    process.on('unhandledRejection', naoTratado)
    try {
      await caixa({ onSubmitMessage: vi.fn(), isRunning: false, value: '' })
      await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
    } finally {
      process.off('unhandledRejection', naoTratado)
    }

    expect(reler).toHaveBeenCalledTimes(1)
    expect(naoTratado).not.toHaveBeenCalled()
  })
})

describe('links que o chat bloquearia (RCHFLW-284 CP-08)', () => {
  it('a resposta chega ao renderizador da biblioteca sem o link relativo solto', async () => {
    await slot(p => (p.messageView as { assistantMessage: { markdownRenderer: unknown } })
      .assistantMessage.markdownRenderer, {
      content: 'Confira na página de [Fluxos / Workflows](workflows) ou em [Execuções](/executions).',
      className: 'x',
    })

    expect(lib.markdown.at(-1)).toEqual({
      content: 'Confira na página de Fluxos / Workflows ou em [Execuções](/executions).',
      className: 'x',
    })
  })

  it('só o destino que o sanitizador bloqueia vira texto', () => {
    // Bloqueados pelo rehype-harden do Streamdown: relativo solto e vazio.
    expect(withoutBlockedChatLinks('[Fluxos](workflows)')).toBe('Fluxos')
    expect(withoutBlockedChatLinks('[a execução](executions/exec-1 "abrir")')).toBe('a execução')
    expect(withoutBlockedChatLinks('[aqui]()')).toBe('aqui')
    // Passam: esquema, raiz, relativo com ./ e âncora.
    for (const ok of ['[s](https://archflow.dev)', '[m](mailto:a@b.c)', '[r](/workflows)', '[p](./x)', '[h](#topo)']) {
      expect(withoutBlockedChatLinks(ok)).toBe(ok)
    }
    // Esquema perigoso continua com a marca do sanitizador; imagem e código não são mexidos.
    expect(withoutBlockedChatLinks('[x](javascript:alert(1))')).toBe('[x](javascript:alert(1))')
    expect(withoutBlockedChatLinks('![logo](logo.png)')).toBe('![logo](logo.png)')
    expect(withoutBlockedChatLinks('use `[a](b)` e\n```\n[c](d)\n```')).toBe('use `[a](b)` e\n```\n[c](d)\n```')
  })
})
