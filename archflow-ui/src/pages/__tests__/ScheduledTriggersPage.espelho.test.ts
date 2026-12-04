/**
 * RCHFLW-306: em Gatilhos agendados, as ações da linha no espelho acessível da tabela (o que o teclado e o leitor de
 * tela alcançam) fazem o mesmo que os ícones desenhados, uma vez por clique: "Editar" abre o formulário com o gatilho,
 * e "Disparar agora" dispara uma vez sem que o clique da linha abra também a edição.
 *
 * <p>A tabela é a real: no jsdom ela desenha só o espelho acessível, em que cada ação visível é um botão.</p>
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { entrarComo } from '../../lib/__tests__/papeisDeTeste'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { fireEvent, waitFor, within } from '@testing-library/dom'

const triggersMock = vi.hoisted(() => ({
  list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), fireNow: vi.fn(),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' } }),
}))
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn(), hide: vi.fn() } }))
vi.mock('../../components/PropertyPanel/useCatalog', () => ({
  useCatalog: () => ({
    agents: [], assistants: [], tools: [], embeddings: [], memories: [], vectorstores: [], chains: [],
    loading: false, usingFallback: false,
  }),
}))
vi.mock('../../services/triggers-api', () => ({ triggersApi: triggersMock }))

import ScheduledTriggersPage from '../ScheduledTriggersPage'

const GATILHO = {
  id: 'trg-1', name: 'Diário', cronExpression: '0 0 2 * * ?', tenantId: '__default__',
  agentId: 'conversational-agent', payload: {}, enabled: true, createdAt: '2026-11-24T10:00:00Z',
}

let root: Root | null = null
let container: HTMLDivElement

beforeEach(() => {
  vi.clearAllMocks()
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  ;(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    dispatchEvent: () => false,
  })) as any
  if (!(document as any).fonts) {
    Object.defineProperty(document, 'fonts', {
      value: { addEventListener() {}, removeEventListener() {} }, configurable: true,
    })
  }
  triggersMock.list.mockResolvedValue([GATILHO])
  // ADMIN: edita (workflow:update) e dispara (workflow:execute).
  entrarComo('ADMIN')
})

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = null
  container?.remove()
})

async function linhaDoGatilho() {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(h(MantineProvider, { env: 'test' }, h(ScheduledTriggersPage)))
  })
  const ui = within(container)
  await waitFor(() => ui.getByTestId('trigger-trg-1'))
  return within(ui.getByTestId('trigger-trg-1'))
}

const body = () => within(document.body)

describe('Gatilhos — ações da linha no espelho acessível (RCHFLW-306)', () => {
  it('"Editar" abre o formulário com o gatilho da linha', async () => {
    const linha = await linhaDoGatilho()
    expect(body().queryByTestId('trigger-save')).toBeNull()

    await act(async () => { fireEvent.click(linha.getByRole('button', { name: 'triggers.edit' })) })

    await waitFor(() => body().getByTestId('trigger-save'))
    expect((body().getByTestId('trigger-name') as HTMLInputElement).value).toBe('Diário')
    expect(triggersMock.update).not.toHaveBeenCalled()
  })

  it('"Disparar agora" dispara uma vez e não abre a edição (o clique da linha não vem junto)', async () => {
    triggersMock.fireNow.mockResolvedValue({ ...GATILHO, lastRequestId: null })
    const linha = await linhaDoGatilho()

    await act(async () => { fireEvent.click(linha.getByRole('button', { name: 'triggers.fireNow' })) })

    await waitFor(() => expect(triggersMock.fireNow).toHaveBeenCalledTimes(1))
    expect(triggersMock.fireNow).toHaveBeenCalledWith('trg-1')
    expect(body().queryByTestId('trigger-save')).toBeNull()
  })
})
