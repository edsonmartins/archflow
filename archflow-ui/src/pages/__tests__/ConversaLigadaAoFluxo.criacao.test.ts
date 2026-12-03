/**
 * Conversa ligada a um fluxo: "Nova conversa" pergunta o fluxo (opcional). Com um fluxo escolhido, a conversa nasce
 * ligada a ele; sem, é a conversa de sempre, respondida pelo assistente.
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { MantineProvider } from '@mantine/core'
import { fireEvent, waitFor, within } from '@testing-library/dom'
import { entrarComo } from '../../lib/__tests__/papeisDeTeste'

const conversationApiMock = vi.hoisted(() => ({ listConversations: vi.fn(), createConversation: vi.fn() }))
const workflowApiMock = vi.hoisted(() => ({ list: vi.fn() }))

const tradutor = vi.hoisted(() => ({
  t: (k: string) => k,
  i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' },
}))
vi.mock('react-i18next', () => ({ useTranslation: () => tradutor }))
vi.mock('../../services/conversation-api', () => ({ conversationApi: conversationApiMock }))
vi.mock('../../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/api')>()
  return { ...actual, workflowApi: workflowApiMock }
})
vi.mock('../../components/VTable', async () => {
  const { createElement } = await import('react')
  return {
    VxTable: () => createElement('div', { 'data-testid': 'tabela' }),
    colunaApagada: (c: unknown) => c,
    colunaStatus: (c: unknown) => c,
    colunaDupla: (c: unknown) => c,
  }
})
vi.mock('../../components/VTable/tokens', () => ({ selo: () => ({ tinta: '#000' }) }))

import ConversationsListPage from '../ConversationsListPage'

let root: Root | null = null
let container: HTMLDivElement

beforeEach(() => {
  entrarComo('ADMIN')
  vi.clearAllMocks()
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  ;(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    dispatchEvent: () => false,
  })) as any
  Element.prototype.scrollIntoView ??= function () {}
  conversationApiMock.listConversations.mockResolvedValue({ items: [], page: 0, pageSize: 100, total: 0 })
  conversationApiMock.createConversation.mockResolvedValue({ id: 'nova' })
  workflowApiMock.list.mockResolvedValue([
    { id: 'wf-1', name: 'Cadastro', description: '', version: '1', status: 'draft', updatedAt: '' },
    { id: 'wf-2', name: 'Suporte', description: '', version: '1', status: 'draft', updatedAt: '' },
  ])
})

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = null
  container?.remove()
})

async function render() {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(h(MantineProvider, null, h(MemoryRouter, { initialEntries: ['/conversations'] },
      h(Routes, null,
        h(Route, { path: '/conversations', element: h(ConversationsListPage) }),
        h(Route, { path: '/conversations/:id', element: h('div', { 'data-testid': 'aberta' }) })))))
  })
  return within(document.body)
}

async function abreDialogo(ui: ReturnType<typeof within>) {
  await act(async () => { fireEvent.click(ui.getByTestId('conversation-new')) })
  return waitFor(() => ui.getByTestId('conversation-new-workflow') as HTMLInputElement)
}

describe('Nova conversa — fluxo opcional', () => {
  it('escolhido um fluxo, a conversa nasce ligada a ele', async () => {
    const ui = await render()
    const select = await abreDialogo(ui)
    await waitFor(() => expect(workflowApiMock.list).toHaveBeenCalled())
    await waitFor(() => expect(select.disabled).toBe(false))

    await act(async () => { fireEvent.click(select) })
    // As opções do combobox do Mantine ficam escondidas para o jsdom (sem layout): procuradas com hidden.
    const opcao = await waitFor(() => ui.getByRole('option', { name: 'Suporte', hidden: true }))
    await act(async () => { fireEvent.click(opcao) })
    expect(container.textContent + document.body.textContent).toContain('conversations.newWithWorkflowHint')
    await act(async () => { fireEvent.click(ui.getByTestId('conversation-new-start')) })

    expect(conversationApiMock.createConversation).toHaveBeenCalledWith('wf-2')
    await waitFor(() => ui.getByTestId('aberta'))
  })

  it('sem fluxo, é a conversa de sempre', async () => {
    const ui = await render()
    await abreDialogo(ui)
    expect(document.body.textContent).toContain('conversations.newWithoutWorkflowHint')

    await act(async () => { fireEvent.click(ui.getByTestId('conversation-new-start')) })

    expect(conversationApiMock.createConversation).toHaveBeenCalledWith(null)
  })

  it('a recusa do servidor aparece no diálogo, que continua aberto', async () => {
    const { ApiError } = await import('../../services/api')
    conversationApiMock.createConversation.mockRejectedValue(
      new ApiError(400, 'Fluxo não encontrado neste tenant: wf-2'))
    const ui = await render()
    await abreDialogo(ui)

    await act(async () => { fireEvent.click(ui.getByTestId('conversation-new-start')) })

    await waitFor(() => expect(ui.getByTestId('conversation-new-error').textContent)
      .toContain('Fluxo não encontrado neste tenant'))
    expect(ui.queryByTestId('aberta')).toBeNull()
  })
})
