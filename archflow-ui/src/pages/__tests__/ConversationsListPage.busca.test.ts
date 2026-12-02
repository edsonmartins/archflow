/**
 * QA8 (RCHFLW-253): a busca de conversas fazia uma requisição por tecla e uma resposta velha (de um termo parcial)
 * podia sobrescrever a lista; e o card "Conversas" contava no máximo as 100 carregadas.
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { MantineProvider } from '@mantine/core'
import { entrarComo } from '../../lib/__tests__/papeisDeTeste'

const conversationApiMock = vi.hoisted(() => ({ listConversations: vi.fn(), createConversation: vi.fn() }))

// `t` estável, como o do i18next: a página o tem nas dependências da leitura, e um `t` novo a cada render relia
// a lista sem parar.
const tradutor = vi.hoisted(() => ({
  t: (k: string, o?: Record<string, unknown>) => (o && typeof o === 'object' && 'total' in o ? `${k}:${o.total}` : k),
  i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' },
}))
vi.mock('react-i18next', () => ({ useTranslation: () => tradutor }))
vi.mock('../../services/conversation-api', () => ({ conversationApi: conversationApiMock }))
vi.mock('../../components/VTable', async () => {
  const { createElement } = await import('react')
  return {
    VxTable: ({ records }: { records: Array<{ id: string }> }) =>
      createElement('div', { 'data-testid': 'tabela' }, records.map((r) =>
        createElement('span', { key: r.id, 'data-testid': `linha-${r.id}` }, r.id))),
    colunaApagada: (c: unknown) => c,
    colunaStatus: (c: unknown) => c,
    colunaDupla: (c: unknown) => c,
  }
})
vi.mock('../../components/VTable/tokens', () => ({ selo: () => ({ tinta: '#000' }) }))

import ConversationsListPage, { SEARCH_DEBOUNCE_MS } from '../ConversationsListPage'

let root: Root | null = null
let container: HTMLDivElement

const conv = (id: string) => ({ id, status: 'ACTIVE', createdAt: '2026-11-30T12:00:00Z', updatedAt: '2026-11-30T12:00:00Z' })
const pagina = (ids: string[], total = ids.length) => ({ items: ids.map(conv), page: 0, pageSize: 100, total })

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
    root!.render(h(MantineProvider, null, h(MemoryRouter, null, h(ConversationsListPage))))
  })
}

/** O debounce com o relógio real: os timers falsos travam o render do Mantine aqui. */
async function espera(ms: number) {
  await act(async () => { await new Promise((r) => setTimeout(r, ms)) })
}

async function digita(valor: string) {
  const input = container.querySelector('input[aria-label="conversations.search"]') as HTMLInputElement
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setter.call(input, valor)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('ConversationsListPage — busca e total (QA8, RCHFLW-253)', () => {
  it('digitar rápido faz uma busca só, com o termo final', async () => {
    conversationApiMock.listConversations.mockResolvedValue(pagina(['c1']))
    await render()
    conversationApiMock.listConversations.mockClear()

    await digita('p')
    await digita('pe')
    await digita('ped')
    await espera(SEARCH_DEBOUNCE_MS + 100)

    expect(conversationApiMock.listConversations).toHaveBeenCalledTimes(1)
    expect(conversationApiMock.listConversations).toHaveBeenCalledWith(expect.objectContaining({ search: 'ped' }))
  })

  it('a resposta velha que chega depois não sobrescreve a lista atual', async () => {
    let soltaVelha!: (v: unknown) => void
    conversationApiMock.listConversations
      .mockReturnValueOnce(new Promise((r) => { soltaVelha = r }))
      .mockResolvedValue(pagina(['nova']))
    await render()

    await digita('x')
    await espera(SEARCH_DEBOUNCE_MS + 100)
    expect(container.querySelector('[data-testid="linha-nova"]')).not.toBeNull()

    await act(async () => { soltaVelha(pagina(['velha'])) })
    expect(container.querySelector('[data-testid="linha-velha"]')).toBeNull()
    expect(container.querySelector('[data-testid="linha-nova"]')).not.toBeNull()
  })

  it('o card mostra o total do servidor e avisa que a lista é só das mais recentes', async () => {
    conversationApiMock.listConversations.mockResolvedValue(pagina(['c1', 'c2'], 250))
    await render()

    expect(container.textContent).toContain('250')
    expect(container.textContent).toContain('conversations.stats.totalPartial:250')
  })
})
