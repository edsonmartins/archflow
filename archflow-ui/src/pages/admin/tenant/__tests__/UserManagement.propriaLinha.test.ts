/**
 * RCHFLW-215: na própria linha, a tela não oferece remover nem trocar a função.
 *
 * <p>O servidor recusa as duas coisas (SELF_REMOVE, SELF_ROLE_CHANGE). Antes o admin — único administrador — via a
 * lixeira na própria linha, confirmava o diálogo e só então ouvia "você não pode remover a si mesmo". Nas linhas dos
 * outros, as ações continuam.</p>
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'

const userApiMock = vi.hoisted(() => ({
  list: vi.fn(), roles: vi.fn(), invite: vi.fn(), update: vi.fn(), remove: vi.fn(), revoke: vi.fn(),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' } }),
}))
vi.mock('../../../../services/admin-api', () => ({
  userApi: userApiMock,
  invitationLink: (token: string) => `http://localhost/accept-invite?token=${token}`,
}))
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn(), hide: vi.fn() } }))
vi.mock('../../../../lib/confirm', () => ({ confirmAction: vi.fn() }))

import UserManagement from '../UserManagement'
import { useAuthStore } from '../../../../stores/auth-store'

const EU = {
  id: 'user-1', name: 'System Administrator', email: 'admin@archflow.local', role: 'ADMIN', status: 'active',
  lastAccessAt: '2026-11-25T12:00:00Z', invitationExpiresAt: null,
}
const OUTRO = { ...EU, id: 'user-2', name: 'Maria', email: 'maria@empresa.com', role: 'DESIGNER' }

let root: Root | null = null
let container: HTMLDivElement

beforeEach(() => {
  vi.clearAllMocks()
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    dispatchEvent: () => false,
  })) as any
  ;(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
  userApiMock.list.mockResolvedValue([EU, OUTRO])
  userApiMock.roles.mockResolvedValue([{ name: 'ADMIN', description: '', permissions: ['*:*'] }])
  useAuthStore.setState({ user: { id: 'user-1', username: 'admin' } as any })
})

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = null
  container?.remove()
  useAuthStore.setState({ user: null })
})

async function render() {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => { root!.render(h(MantineProvider, null, h(UserManagement))) })
}

/** As ações de cada linha, pelo espelho acessível da tabela (o canvas não existe no jsdom). */
function acoesDaLinha(nome: string): string[] {
  const linha = [...container.querySelectorAll('tbody tr')].find(tr => tr.textContent?.includes(nome))
  expect(linha, `linha de ${nome}`).toBeTruthy()
  return [...linha!.querySelectorAll('button')].map(b => b.textContent ?? '')
}

describe('Usuários — ações na própria linha (RCHFLW-215)', () => {
  it('a própria linha não tem remover nem editar a função; a dos outros tem as duas', async () => {
    await render()

    expect(acoesDaLinha('System Administrator')).toEqual([])
    expect(acoesDaLinha('Maria')).toEqual(['admin.tenant.users.editTooltip', 'admin.tenant.users.remove'])
  })
})
