/**
 * O nome das páginas que o Copilot abre (RCHFLW-275, RCHFLW-300). O chat mostrava a chave crua da página
 * («executions», «dynamic-workflow», «agent-lab»), o toast mostrava os dois idiomas juntos («Execuções / Executions»)
 * e o mapa que vai ao agente seguia com "Workflow Dinâmico" depois de o menu passar a dizer "Fluxo dinâmico" — o agente
 * repetia o nome antigo. Agora chat e toast usam o nome do item do menu no idioma da interface, e o mapa do agente é
 * conferido com os dois locales.
 *
 * <p>Com o i18n real do app (os dois idiomas), como o AppCopilotSidebar.i18n.test.</p>
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement as h, act, type ComponentType } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

type Tool = {
  name: string
  handler: (args: Record<string, unknown>) => Promise<unknown>
  render?: ComponentType<{ args: Record<string, unknown> }>
}
const tools = vi.hoisted(() => new Map<string, Tool>())
const contexts = vi.hoisted(() => new Map<string, unknown>())
const show = vi.hoisted(() => vi.fn())

vi.mock('@copilotkit/react-core/v2', () => ({
  useAgentContext: ({ description, value }: { description: string; value: unknown }) => {
    contexts.set(description, value)
  },
  useFrontendTool: (tool: Tool) => { tools.set(tool.name, tool) },
}))
vi.mock('@mantine/notifications', () => ({ notifications: { show, hide: vi.fn(), update: vi.fn() } }))
vi.mock('../../../services/api', () => ({
  api: { post: vi.fn() },
  workflowApi: { list: vi.fn(async () => []), create: vi.fn() },
  executionApi: {},
}))
vi.mock('../../../services/knowledge-api', () => ({ knowledgeApi: { listBases: vi.fn(async () => []) } }))

import i18n from '../../../i18n'
import CopilotAppOperator, { PAGE_MENU_NAMES, PAGE_NAV_KEYS, pageMenuLabel } from '../CopilotAppOperator'
import { useWorkflowStore } from '../../../stores/workflow-store'
import ptBR from '../../../i18n/locales/pt-BR.json'
import en from '../../../i18n/locales/en.json'

const nav = (locale: unknown, key: string) => key.split('.')
  .reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], locale) as string | undefined

const roots: Root[] = []
const containers: HTMLElement[] = []

async function mount(element: ReturnType<typeof h>) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  containers.push(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () => { root.render(element) })
  return container
}

beforeEach(async () => {
  tools.clear(); contexts.clear(); show.mockReset()
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  useWorkflowStore.setState({
    workflowsStatus: 'loaded', workflows: [], fetchWorkflows: vi.fn(async () => {}) as never,
  })
  await i18n.changeLanguage('pt-BR')
})

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  for (const c of containers.splice(0)) c.remove()
  await i18n.changeLanguage('pt-BR')
})

describe('nomes das páginas que vão ao agente (RCHFLW-300)', () => {
  it('cada página tem o item do menu, e o nome é o do menu em pt-BR e em en', () => {
    expect(Object.keys(PAGE_NAV_KEYS).sort()).toEqual(Object.keys(PAGE_MENU_NAMES).sort())
    for (const [page, key] of Object.entries(PAGE_NAV_KEYS)) {
      const pt = nav(ptBR, key)
      const eng = nav(en, key)
      expect(pt, `${key} em pt-BR`).toBeTruthy()
      expect(eng, `${key} em en`).toBeTruthy()
      expect(PAGE_MENU_NAMES[page], page).toBe([...new Set([pt, eng])].join(' / '))
    }
    expect(PAGE_MENU_NAMES['dynamic-workflow']).toBe('Fluxo dinâmico / Dynamic Workflow')
  })
})

describe('chat e toast do navigateTo com o nome do menu, no idioma da interface (RCHFLW-275, RCHFLW-300)', () => {
  async function linhaDoChat(page: string): Promise<string | null | undefined> {
    await mount(h(MemoryRouter, { initialEntries: ['/'] }, h(CopilotAppOperator)))
    const chat = await mount(h(tools.get('navigateTo')!.render!, { args: { page } }))
    return chat.querySelector('[data-testid="copilot-navigation-message"]')?.textContent
  }

  it('em português: «Execuções», «Fluxo dinâmico», «Agent lab» — não a chave', async () => {
    expect(await linhaDoChat('executions')).toBe('Abrindo «Execuções»…')
    expect(await linhaDoChat('dynamic-workflow')).toBe('Abrindo «Fluxo dinâmico»…')
    expect(await linhaDoChat('agent-lab')).toBe('Abrindo «Agent lab»…')
  })

  it('em inglês: o nome do menu em inglês', async () => {
    await i18n.changeLanguage('en')
    expect(await linhaDoChat('dynamic-workflow')).toBe('Opening «Dynamic Workflow»…')
    expect(await linhaDoChat('executions')).toBe('Opening «Executions»…')
  })

  it('pela rota também; página desconhecida fica como veio', () => {
    const t = i18n.getFixedT('pt-BR')
    expect(pageMenuLabel('/playground/orchestration', t)).toBe('Fluxo dinâmico')
    expect(pageMenuLabel('voice', t)).toBe('Voz')
    expect(pageMenuLabel('marketplace', t)).toBe('marketplace')
    expect(pageMenuLabel('constructor', t)).toBe('constructor')
  })

  it('o toast diz o nome do menu, sem os dois idiomas juntos', async () => {
    await mount(h(MemoryRouter, { initialEntries: ['/'] }, h(CopilotAppOperator)))

    // Fora do act, como o CopilotKit chama: o toast sai depois que a rota mudou (RCHFLW-284), e dentro do act a troca
    // só seria aplicada no fim.
    await tools.get('navigateTo')!.handler({ page: 'dynamic-workflow' })

    expect(show).toHaveBeenCalledWith({ message: 'Abrindo «Fluxo dinâmico»…' })
  })
})
