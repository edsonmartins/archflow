/**
 * Polimento do Inbox do Linktor (QA8, RCHFLW-255).
 *
 * <ul>
 *   <li>Depois de uma falha na carga, o polling que volta a ler as conversas tira o alerta e devolve a tabela —
 *   antes os cartões mostravam números e a tabela seguia vazia, com o alerta vermelho.</li>
 *   <li>Os erros do Linktor chegam traduzidos, pelo código/status que o backend manda — não a frase em inglês, e
 *   o "desligado" não depende mais de achar "disabled" na frase.</li>
 *   <li>O estado do canal (connected/disconnected) aparece traduzido.</li>
 * </ul>
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { entrarComo } from '../../lib/__tests__/papeisDeTeste'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { MantineProvider } from '@mantine/core'
import { fireEvent, waitFor, within } from '@testing-library/dom'

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' } }),
}))
vi.mock('i18next', () => ({ default: { t: (k: string) => k } }))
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

const CONVERSA = {
    id: 'conv-1', status: 'open', unread_count: 1, updated_at: '2026-11-27T18:00:00Z',
    contact: { id: 'c-1', name: 'Ale' },
    channel: { id: 'ch-1', type: 'whatsapp', name: 'WhatsApp' },
}

/** Resposta de erro da vez (status + corpo), ou null para responder normalmente. */
let falha: { status: number; corpo: unknown } | null = null

function rede() {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (falha) return new Response(JSON.stringify(falha.corpo), { status: falha.status })
        const json = (corpo: unknown) => new Response(JSON.stringify(corpo), { status: 200 })
        if (url.includes('/admin/linktor/inbox/channels')) {
            return json([{ id: 'ch-1', name: 'WhatsApp', type: 'whatsapp', connection_status: 'connected' }])
        }
        if (url.includes('/admin/linktor/inbox/conversations')) return json([CONVERSA])
        return json([])
    }))
}

let root: Root | null = null
let container: HTMLDivElement

async function montar() {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
        root!.render(h(MantineProvider, null, h(MemoryRouter, null, h(LinktorInboxPage))))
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
    falha = null
    rede()
})

afterEach(async () => {
    await act(async () => { root?.unmount() })
    root = null
    container?.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

describe('Inbox do Linktor — polimento QA8', () => {
    it('depois de uma falha na carga, o polling que lê as conversas tira o alerta e devolve a tabela', async () => {
        falha = { status: 502, corpo: { error: 'Linktor did not respond: ConnectException', code: 'LINKTOR_UNREACHABLE' } }
        const ui = await montar()
        await waitFor(() => ui.getByTestId('linktor-inbox-error'))
        expect(ui.getByText('linktor.inbox.errors.unreachable')).toBeTruthy()
        expect(ui.queryByTestId('lk-conv-conv-1')).toBeNull()

        falha = null
        await passar(INBOX_POLL_MS)

        await waitFor(() => ui.getByTestId('lk-conv-conv-1'))
        expect(ui.queryByTestId('linktor-inbox-error')).toBeNull()
    })

    it('reteste QA10: chave com caractere que não vai num cabeçalho HTTP — frase traduzida, sem repetir a chave', async () => {
        falha = { status: 503, corpo: { error: 'Linktor API key or access token has characters that cannot be sent in an HTTP header',
            code: 'LINKTOR_BAD_CREDENTIAL' } }
        const ui = await montar()
        await waitFor(() => ui.getByTestId('linktor-inbox-error'))
        expect(ui.getByText('linktor.inbox.errors.badCredential')).toBeTruthy()
        expect(ui.queryByText(/cannot be sent/)).toBeNull()
    })

    it('integração desligada é reconhecida pelo código, sem depender da frase', async () => {
        falha = { status: 503, corpo: { error: 'qualquer frase', code: 'LINKTOR_DISABLED' } }
        const ui = await montar()

        await waitFor(() => ui.getByText('linktor.inbox.disabledBody'))
    })

    it.each([
        [503, { error: 'Linktor apiBaseUrl is not configured', code: 'LINKTOR_NOT_CONFIGURED' }, 'linktor.inbox.errors.notConfigured'],
        [502, { error: 'Linktor /conversations returned HTTP 401 — x', linktorStatus: 401 }, 'linktor.inbox.errors.unauthorized'],
        [502, { error: 'Linktor /conversations returned HTTP 500 — x', linktorStatus: 500 }, 'linktor.inbox.errors.httpStatus'],
    ])('erro %i do Linktor chega traduzido, não em inglês', async (status, corpo, chave) => {
        falha = { status, corpo }
        const ui = await montar()

        await waitFor(() => ui.getByText(chave))
        expect(container.textContent).not.toContain('Linktor')
    })

    it('o estado do canal aparece traduzido', async () => {
        const ui = await montar()
        await waitFor(() => ui.getByTestId('lk-conv-conv-1'))

        await act(async () => { fireEvent.click(ui.getByText('linktor.inbox.tabs.channels')) })

        const selo = await waitFor(() => ui.getByTestId('lk-channel-status'))
        expect(selo.textContent).toBe('linktor.inbox.channelStatus.connected')
    })
})
