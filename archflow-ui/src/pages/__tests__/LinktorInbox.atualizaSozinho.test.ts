/**
 * RCHFLW-217: o Inbox do Linktor e a conversa se atualizam sozinhos.
 *
 * <p>No teste real pelo WhatsApp, a mensagem do cliente chegava ao Linktor e a tela do archflow não mudava — só
 * aparecia no Atualizar, e quem atendia pela conversa aberta não via a resposta do cliente. Agora as duas telas
 * releem em segundo plano (como a fila de aprovações): a lista a cada {@link INBOX_POLL_MS}, a conversa a cada
 * {@link CONVERSATION_POLL_MS}, sem apagar o que está na tela quando uma leitura falha, e sem tocar no rascunho.</p>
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

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' } }),
}))
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn(), hide: vi.fn() } }))
vi.mock('../../components/VTable', async (importOriginal) => {
    const real = await importOriginal<Record<string, unknown>>()
    type Linha = Record<string, unknown>
    return {
        ...real,
        VxTable: ({ records, rowTestId }: { records: Linha[]; rowTestId?: (r: Linha) => string }) =>
            h('table', null, h('tbody', null, records.map((r, i) =>
                h('tr', { key: i, 'data-testid': rowTestId?.(r) }, h('td', null, String(r.id)))))),
    }
})

import LinktorInboxPage, { INBOX_POLL_MS } from '../LinktorInboxPage'
import LinktorConversationPage, { CONVERSATION_POLL_MS } from '../LinktorConversationPage'

const CONVERSA = {
    id: 'conv-1', status: 'open', unread_count: 1, updated_at: '2026-11-27T18:00:00Z',
    contact: { id: 'c-1', name: 'Ale' },
    channel: { id: 'ch-1', type: 'whatsapp_remote', name: 'WhatsApp' },
}

/** O que o servidor devolve agora — o teste troca no meio, como a mensagem que chega do WhatsApp. */
let conversas: unknown[] = []
let mensagens: unknown[] = []
let falhar = false

function rede() {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        const json = (corpo: unknown) => new Response(JSON.stringify(corpo), { status: 200 })
        if (falhar) return new Response('{"message":"fora do ar"}', { status: 503 })
        if (url.endsWith('/admin/linktor/inbox/users')) return json([])
        if (url.includes('/conversations/conv-1/messages')) return json(mensagens)
        if (url.endsWith('/conversations/conv-1')) return json(CONVERSA)
        if (url.includes('/admin/linktor/inbox/conversations')) return json(conversas)
        return json([])
    }))
}

let root: Root | null = null
let container: HTMLDivElement

async function montar(elemento: ReturnType<typeof h>, rota = '/') {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
        root!.render(h(MantineProvider, null, h(MemoryRouter, { initialEntries: [rota] }, elemento)))
    })
    return within(container)
}

const passar = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }

beforeEach(() => {
    entrarComo('ADMIN')
    vi.useFakeTimers({ shouldAdvanceTime: true })
    ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
    window.matchMedia ??= ((q: string) => ({
        matches: false, media: q, onchange: null,
        addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
        dispatchEvent: () => false,
    })) as any
    ;(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
    if (!(document as any).fonts) {
        Object.defineProperty(document, 'fonts', {
            value: { addEventListener() {}, removeEventListener() {} }, configurable: true,
        })
    }
    falhar = false
    conversas = [{ ...CONVERSA }]
    mensagens = [{ id: 'm1', sender_type: 'contact', content: 'Oi', created_at: '2026-11-27T18:00:00Z' }]
    rede()
})

afterEach(async () => {
    await act(async () => { root?.unmount() })
    root = null
    container?.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

describe('Inbox do Linktor — lista se atualiza sozinha', () => {
    it('a conversa nova do WhatsApp aparece sem clicar em Atualizar', async () => {
        const ui = await montar(h(LinktorInboxPage))
        await waitFor(() => ui.getByTestId('lk-conv-conv-1'))
        expect(ui.queryByTestId('lk-conv-conv-2')).toBeNull()

        conversas = [{ ...CONVERSA, id: 'conv-2', contact: { id: 'c-2', name: 'Novo' } }, { ...CONVERSA }]
        await passar(INBOX_POLL_MS)

        await waitFor(() => ui.getByTestId('lk-conv-conv-2'))
    })

    it('com a aba do navegador escondida não relê; volta a ler quando ela reaparece', async () => {
        const ui = await montar(h(LinktorInboxPage))
        await waitFor(() => ui.getByTestId('lk-conv-conv-1'))

        const visibilidade = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
        conversas = [{ ...CONVERSA, id: 'conv-2', contact: { id: 'c-2', name: 'Novo' } }, { ...CONVERSA }]
        await passar(INBOX_POLL_MS * 3)
        expect(ui.queryByTestId('lk-conv-conv-2')).toBeNull()

        visibilidade.mockReturnValue('visible')
        await passar(INBOX_POLL_MS)
        await waitFor(() => ui.getByTestId('lk-conv-conv-2'))
        visibilidade.mockRestore()
    })

    it('uma leitura que falha não apaga a lista que está na tela', async () => {
        const ui = await montar(h(LinktorInboxPage))
        await waitFor(() => ui.getByTestId('lk-conv-conv-1'))

        falhar = true
        await passar(INBOX_POLL_MS)

        expect(ui.getByTestId('lk-conv-conv-1')).toBeTruthy()
    })
})

describe('Conversa do Linktor — mensagens novas aparecem sozinhas', () => {
    const conversa = () => montar(
        h(Routes, null, h(Route, { path: '/admin/linktor/inbox/:id', element: h(LinktorConversationPage) })),
        '/admin/linktor/inbox/conv-1')

    it('a resposta do cliente chega à tela sem Atualizar, e o rascunho do operador fica intacto', async () => {
        const ui = await conversa()
        await waitFor(() => expect(ui.getAllByTestId('lk-message')).toHaveLength(1))

        const rascunho = ui.getByPlaceholderText('linktor.conversation.replyPlaceholder') as HTMLTextAreaElement
        await act(async () => { fireEvent.change(rascunho, { target: { value: 'Estou verificando' } }) })

        mensagens = [
            { id: 'm2', sender_type: 'contact', content: 'Tá aí?', created_at: '2026-11-27T18:01:00Z' },
            ...mensagens,
        ]
        await passar(CONVERSATION_POLL_MS)

        await waitFor(() => expect(ui.getAllByTestId('lk-message')).toHaveLength(2))
        expect(ui.getByText('Tá aí?')).toBeTruthy()
        expect(rascunho.value).toBe('Estou verificando')
    })

    it('com a aba do navegador escondida não relê a conversa', async () => {
        const ui = await conversa()
        await waitFor(() => expect(ui.getAllByTestId('lk-message')).toHaveLength(1))

        const visibilidade = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
        mensagens = [{ id: 'm2', sender_type: 'contact', content: 'Tá aí?', created_at: '2026-11-27T18:01:00Z' },
            ...mensagens]
        await passar(CONVERSATION_POLL_MS * 3)
        expect(ui.getAllByTestId('lk-message')).toHaveLength(1)
        visibilidade.mockRestore()
    })

    it('RCHFLW-224: o que o operador e o bot mandaram mostra se chegou; a do cliente não', async () => {
        mensagens = [
            { id: 'm3', sender_type: 'bot', content: 'Pedido 4882 anotado', status: 'read',
              created_at: '2026-11-27T18:02:00Z' },
            { id: 'm2', sender_type: 'user', content: 'Estou verificando', status: 'failed',
              created_at: '2026-11-27T18:01:00Z' },
            { id: 'm1', sender_type: 'contact', content: 'Oi', status: 'read', created_at: '2026-11-27T18:00:00Z' },
        ]
        const ui = await conversa()
        await waitFor(() => expect(ui.getAllByTestId('lk-message')).toHaveLength(3))

        const entregas = ui.getAllByTestId('lk-message').map(m =>
            m.querySelector('[data-testid="lk-message-delivery"]')?.getAttribute('data-status') ?? null)
        expect(entregas).toEqual([null, 'failed', 'read'])
        expect(ui.getByText('linktor.conversation.delivery.failed')).toBeTruthy()
    })

    it('uma leitura que falha não apaga as mensagens da tela', async () => {
        const ui = await conversa()
        await waitFor(() => expect(ui.getAllByTestId('lk-message')).toHaveLength(1))

        falhar = true
        await passar(CONVERSATION_POLL_MS)

        expect(ui.getAllByTestId('lk-message')).toHaveLength(1)
    })
})
