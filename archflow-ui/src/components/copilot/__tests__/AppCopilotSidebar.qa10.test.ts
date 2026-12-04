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
}))

vi.mock('@copilotkit/react-core/v2', () => ({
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

beforeEach(() => {
  entrarComo('ADMIN')
  lib.sidebar = []; lib.input = []; lib.markdown = []
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(async () => {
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

    // Lida agora: o envio não relê a lista (RCHFLW-307) e a mensagem sai como veio.
    await act(async () => {
      useWorkflowStore.setState({ workflowsStatus: 'loaded', workflows: [], workflowsFetchedAt: Date.now() })
    })

    expect(lib.input.at(-1)!.textArea).toBeUndefined()
    await (lib.input.at(-1)!.onSubmitMessage as (v: string) => Promise<void>)('quantos fluxos eu tenho?')
    expect(onSubmitMessage).toHaveBeenCalledWith('quantos fluxos eu tenho?')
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
 * RCHFLW-307: o modelo decide pela lista de fluxos do contexto, que só era relida quando uma tela pedia (Fluxos,
 * Início, Execuções, F5). Com o chat já aberto, um fluxo criado em outra aba, por outra pessoa ou pela API não estava
 * nela, e o modelo dizia que ele não existia ou rodava outro de nome parecido. O envio relê a lista antes de a
 * mensagem sair, se a leitura que está no contexto não for recente.
 */
describe('envio relê a lista de fluxos que ficou velha (RCHFLW-307)', () => {
  const ordem: string[] = []

  beforeEach(() => { ordem.length = 0 })

  async function enviar(texto: string) {
    const onSubmitMessage = vi.fn(() => { ordem.push('enviou') })
    await slot(p => p.input, { onSubmitMessage, isRunning: false })
    await act(async () => {
      await (lib.input.at(-1)!.onSubmitMessage as (v: string) => Promise<void>)(texto)
    })
    return onSubmitMessage
  }

  it('lista lida há tempo: relê e só depois envia (o contexto da mensagem já tem o fluxo novo)', async () => {
    const reler = vi.fn(async () => { ordem.push('releu') })
    useWorkflowStore.setState({
      workflowsStatus: 'loaded', workflows: [], workflowsFetchedAt: Date.now() - 60_000, fetchWorkflows: reler as never,
    })

    const onSubmitMessage = await enviar('rode o fluxo qa10 copilot realmente vazio')

    // De fundo: a releitura não pisca a tela de onde o usuário fala com o chat nem mexe no erro dela.
    expect(reler).toHaveBeenCalledWith({ background: true })
    expect(reler).toHaveBeenCalledTimes(1)
    expect(onSubmitMessage).toHaveBeenCalledWith('rode o fluxo qa10 copilot realmente vazio')
    expect(ordem).toEqual(['releu', 'enviou'])
  })

  it('lista lida há pouco: envia sem reler (o limite evita um GET a cada mensagem)', async () => {
    const reler = vi.fn(async () => {})
    useWorkflowStore.setState({
      workflowsStatus: 'loaded', workflows: [], workflowsFetchedAt: Date.now() - 2_000, fetchWorkflows: reler as never,
    })

    const onSubmitMessage = await enviar('e agora?')

    expect(reler).not.toHaveBeenCalled()
    expect(onSubmitMessage).toHaveBeenCalledWith('e agora?')
  })

  it('a releitura que falha não segura a mensagem: ela sai com a lista que já havia', async () => {
    const reler = vi.fn(async () => { throw new Error('rede') })
    useWorkflowStore.setState({
      workflowsStatus: 'loaded', workflows: [], workflowsFetchedAt: Date.now() - 60_000, fetchWorkflows: reler as never,
    })

    const onSubmitMessage = await enviar('rode o fluxo X')

    expect(reler).toHaveBeenCalledTimes(1)
    expect(onSubmitMessage).toHaveBeenCalledWith('rode o fluxo X')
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
