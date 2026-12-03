/**
 * Conversa ligada a um fluxo: o detalhe mostra a que fluxo ela está ligada, com link para o editor — ou que o fluxo foi
 * apagado —, e o chat para de "digitar" quando a resposta da mensagem é um formulário do fluxo.
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { entrarComo } from '../../lib/__tests__/papeisDeTeste'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { MantineProvider } from '@mantine/core'
import { fireEvent, waitFor, within } from '@testing-library/dom'
import type { Conversation } from '../../services/conversation-api'

const apiMock = vi.hoisted(() => ({
  getConversation: vi.fn(),
  getMessages: vi.fn(),
  sendMessage: vi.fn(),
  resumeConversation: vi.fn(),
  cancelConversation: vi.fn(),
}))
const streams = vi.hoisted(() => [] as { emit: (evt: unknown) => void }[])

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string, o?: Record<string, unknown>) => (o && typeof o === 'object'
      ? `${k}:${String(o.name ?? o.id ?? '')}` : k),
    i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' },
  }),
}))
vi.mock('../../services/conversation-api', () => ({ conversationApi: apiMock }))
vi.mock('../../services/event-stream', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/event-stream')>()
  class FakeStream {
    private listeners: ((evt: unknown) => void)[] = []
    constructor() { streams.push({ emit: (evt) => this.listeners.forEach((l) => l(evt)) }) }
    onStatus() { return () => {} }
    onEvent(l: (evt: unknown) => void) { this.listeners.push(l); return () => {} }
    open() {}
    close() {}
  }
  return { ...actual, ArchflowEventStream: FakeStream }
})

import ConversationPage from '../ConversationPage'

let root: Root | null = null
let container: HTMLDivElement

function record(extra: Partial<Conversation> = {}): Conversation {
  return {
    id: 'conv-1', tenantId: 'default', status: 'ACTIVE', messageCount: 1, lastMessage: 'Conversa iniciada',
    createdAt: '2026-12-03T10:00:00Z', updatedAt: '2026-12-03T10:00:00Z', ...extra,
  }
}

beforeEach(() => {
  entrarComo('ADMIN')
  vi.clearAllMocks()
  streams.length = 0
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  ;(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    dispatchEvent: () => false,
  })) as any
  Element.prototype.scrollTo ??= function () {}
  apiMock.getMessages.mockResolvedValue([
    { id: 'm1', role: 'system', content: 'Conversa iniciada', timestamp: '2026-12-03T10:00:00Z' },
  ])
  apiMock.sendMessage.mockResolvedValue({ messageId: 'm2' })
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
    root!.render(
      h(MantineProvider, null,
        h(MemoryRouter, { initialEntries: ['/conversations/conv-1'] },
          h(Routes, null, h(Route, { path: '/conversations/:id', element: h(ConversationPage) })))),
    )
  })
  return within(container)
}

describe('Conversa ligada a um fluxo — detalhe', () => {
  it('mostra o fluxo ligado no cabeçalho e nos detalhes, com link para o editor', async () => {
    apiMock.getConversation.mockResolvedValue(record({ workflowId: 'wf-1', linkedWorkflowId: 'wf-1',
      linkedWorkflowName: 'Cadastro' }))
    const ui = await render()

    const badge = await waitFor(() => ui.getByTestId('conversation-linked-workflow'))
    expect(badge.getAttribute('href')).toBe('/editor/wf-1')
    expect(badge.textContent).toContain('conversationDetail.linkedBadge:Cadastro')
    const link = ui.getByTestId('conversation-linked-workflow-link')
    expect(link.getAttribute('href')).toBe('/editor/wf-1')
    expect(link.textContent).toBe('Cadastro')
    expect(ui.queryByTestId('conversation-linked-deleted')).toBeNull()
  })

  it('fluxo apagado: diz isso, sem link', async () => {
    apiMock.getConversation.mockResolvedValue(record({ linkedWorkflowId: 'wf-x', linkedWorkflowName: null }))
    const ui = await render()

    const badge = await waitFor(() => ui.getByTestId('conversation-linked-workflow'))
    expect(badge.getAttribute('href')).toBeNull()
    expect(badge.textContent).toContain('conversationDetail.linkedDeleted:wf-x')
    expect(ui.getByTestId('conversation-linked-deleted').textContent).toContain('conversationDetail.linkedDeletedHint')
    expect(ui.queryByTestId('conversation-linked-workflow-link')).toBeNull()
  })

  it('conversa sem fluxo: nada de vínculo', async () => {
    apiMock.getConversation.mockResolvedValue(record())
    const ui = await render()
    await waitFor(() => expect(container.textContent).toContain('conversations.statuses.ACTIVE'))
    expect(ui.queryByTestId('conversation-linked-workflow')).toBeNull()
  })

  it('a mensagem que para o fluxo num formulário: o chat mostra o formulário e deixa de "digitar"', async () => {
    apiMock.getConversation.mockResolvedValue(record({ linkedWorkflowId: 'wf-1', linkedWorkflowName: 'Cadastro' }))
    const ui = await render()
    const input = await waitFor(() => ui.getByLabelText('chat.placeholder'))
    await act(async () => { fireEvent.change(input, { target: { value: 'quero me cadastrar' } }) })
    await act(async () => { fireEvent.click(ui.getByText('chat.send')) })
    await waitFor(() => expect(container.querySelector('[aria-label="chat.thinking"]')).not.toBeNull())

    await act(async () => {
      streams[streams.length - 1].emit({
        envelope: { domain: 'interaction', type: 'form', id: 'evt-form', timestamp: '2026-12-03T10:00:05Z' },
        data: { formId: 'f1', title: 'Seu contato', resumeToken: 'tok', executionId: 'exec-1',
          fields: [{ id: 'email', label: 'E-mail', type: 'EMAIL', required: true }] },
      })
    })

    await waitFor(() => expect(container.textContent).toContain('Seu contato'))
    expect(container.querySelector('[aria-label="chat.thinking"]')).toBeNull()
  })

  it('o envio recusado mostra a frase do servidor', async () => {
    const { ApiError } = await import('../../services/api')
    apiMock.getConversation.mockResolvedValue(record({ linkedWorkflowId: 'wf-1', linkedWorkflowName: 'Cadastro' }))
    apiMock.sendMessage.mockRejectedValue(new ApiError(409,
      'A conversa conv-1 espera o envio do formulário; preencha-o para o fluxo continuar.'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const ui = await render()
    const input = await waitFor(() => ui.getByLabelText('chat.placeholder'))
    await act(async () => { fireEvent.change(input, { target: { value: 'oi' } }) })
    await act(async () => { fireEvent.click(ui.getByText('chat.send')) })

    await waitFor(() => expect(container.textContent).toContain('espera o envio do formulário'))
    expect(container.textContent).not.toContain('chat.sendFailed')
  })
})
