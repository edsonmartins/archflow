/**
 * QA8 (RCHFLW-251) — rotas e sessão:
 * - /login com sessão ativa vai para dentro (antes mostrava o formulário);
 * - URL de Administração sem a função: relê o papel, avisa e volta ao início (antes voltava em silêncio);
 * - quem foi promovido em outra janela entra em /admin sem F5 (o papel é relido antes de recusar);
 * - "Voltar ao superadmin" leva à lista de tenants (antes ficava na tela do tenant personificado).
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { fireEvent, waitFor, within } from '@testing-library/dom'
import { MemoryDataRouter, ultimoRoteador } from '../lib/__tests__/roteadorDeTeste'
import { tokenComPapeis } from '../lib/__tests__/papeisDeTeste'

const authApiMock = vi.hoisted(() => ({ logout: vi.fn(), me: vi.fn(), login: vi.fn() }))
const notificationsMock = vi.hoisted(() => ({ show: vi.fn(), hide: vi.fn() }))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' } }),
  Trans: ({ i18nKey }: { i18nKey: string }) => i18nKey,
}))
vi.mock('@mantine/notifications', () => ({ notifications: notificationsMock, Notifications: () => null }))
vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/api')>()
  return { ...actual, authApi: authApiMock }
})
vi.mock('../pages/LoginArchitecture', () => ({ default: () => null }))
vi.mock('../components/layout/LanguageSwitcher', () => ({ default: () => null }))
vi.mock('../components/layout/AppLayout', async () => {
  const { createElement } = await import('react')
  const { Outlet } = await import('react-router-dom')
  return { default: () => createElement('div', { 'data-testid': 'app-layout' }, createElement(Outlet)) }
})
// O AdminLayout simulado mostra a faixa real da personificação.
vi.mock('../components/admin/AdminLayout', async () => {
  const { createElement } = await import('react')
  const { Outlet } = await import('react-router-dom')
  const { ImpersonationBanner } = await import('../components/admin/ImpersonationBanner')
  return {
    default: () => createElement('div', { 'data-testid': 'admin-layout' },
      createElement(ImpersonationBanner), createElement(Outlet)),
  }
})
vi.mock('../pages/WorkflowEditorPage', () => ({ WorkflowEditor: () => 'editor-page' }))
vi.mock('../components/copilot/CopilotGenerateBridge', () => ({ default: () => null, requestCopilotGeneration: vi.fn() }))
vi.mock('../pages/DashboardPage', () => ({ default: () => 'dashboard-page' }))
vi.mock('../pages/WorkflowListPage', () => ({ default: () => 'workflow-list-page' }))
vi.mock('../pages/admin/tenant/UserManagement', () => ({ default: () => 'user-management-page' }))
vi.mock('../pages/admin/superadmin/TenantList', () => ({ default: () => 'tenant-list-page' }))

import { AppRoutes } from '../App'
import { useAuthStore } from '../stores/auth-store'
import { useTenantStore } from '../stores/useTenantStore'

let root: Root | null = null
let container: HTMLDivElement

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    dispatchEvent: () => false,
  })) as any
  useAuthStore.setState({ token: null, user: null, loading: false, error: null })
  useTenantStore.getState().exitImpersonation()
  useTenantStore.getState().setRole('viewer')
})

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = null
  container?.remove()
})

async function render(path: string) {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(h(MantineProvider, null, h(MemoryDataRouter, { initialEntries: [path] }, h(AppRoutes))))
  })
  return within(container)
}

const onde = () => `${ultimoRoteador!.state.location.pathname}${ultimoRoteador!.state.location.search}`

function logadoComo(papel: 'ADMIN' | 'VIEWER') {
  const token = tokenComPapeis([papel])
  sessionStorage.setItem('archflow_token', token)
  useAuthStore.setState({ token, user: { id: 'u-1', username: 'bia', name: 'bia', email: '', roles: [papel] } })
  useTenantStore.getState().setRole(papel === 'ADMIN' ? 'superadmin' : 'viewer')
}

describe('/login com sessão ativa', () => {
  it('vai para o início, sem mostrar o formulário', async () => {
    logadoComo('VIEWER')
    await render('/login')
    await waitFor(() => expect(onde()).toBe('/'))
  })

  it('com ?from=, vai para a página pedida', async () => {
    logadoComo('VIEWER')
    await render('/login?from=%2Fworkflows')
    await waitFor(() => expect(onde()).toBe('/workflows'))
  })

  it('sem sessão, o formulário aparece', async () => {
    const ui = await render('/login')
    expect(ui.getAllByRole('textbox').length).toBeGreaterThan(0)
    expect(onde()).toBe('/login')
  })
})

describe('Administração sem a função', () => {
  it('relê o papel, avisa e volta ao início', async () => {
    logadoComo('VIEWER')
    authApiMock.me.mockResolvedValue({ id: 'u-1', username: 'bia', email: '', roles: ['VIEWER'] })

    await render('/admin/workspace/users')

    await waitFor(() => expect(onde()).toBe('/'))
    expect(authApiMock.me).toHaveBeenCalled()
    expect(notificationsMock.show).toHaveBeenCalledWith(expect.objectContaining({ message: 'common.forbiddenRoute' }))
  })

  it('promovido em outra janela: o papel relido abre a página, sem aviso', async () => {
    logadoComo('VIEWER')
    authApiMock.me.mockResolvedValue({ id: 'u-1', username: 'bia', email: '', roles: ['ADMIN'] })

    const ui = await render('/admin/workspace/users')

    await waitFor(() => expect(ui.getByTestId('admin-layout').textContent).toContain('user-management-page'))
    expect(onde()).toBe('/admin/workspace/users')
    expect(notificationsMock.show).not.toHaveBeenCalled()
  })
})

describe('Voltar ao superadmin', () => {
  it('sai da personificação e leva à lista de tenants', async () => {
    logadoComo('ADMIN')
    useTenantStore.getState().startImpersonation({ id: 'tenant_rio', name: 'Rio', plan: 'trial', status: 'active' })

    const ui = await render('/admin/workspace/users')
    await act(async () => { fireEvent.click(await waitFor(() => ui.getByTestId('impersonation-exit'))) })

    await waitFor(() => expect(onde()).toBe('/admin/tenants'))
    expect(useTenantStore.getState().impersonating).toBeNull()
    expect(sessionStorage.getItem('archflow_impersonate_tenant')).toBeNull()
  })
})
