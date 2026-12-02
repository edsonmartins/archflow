/**
 * QA8 (RCHFLW-251):
 * - entrar com outra conta encerra a anterior como o Sair — no servidor, a personificação, o papel e os fluxos;
 * - a renovação do token relê o `/auth/me`: a função trocada por um admin vale no menu sem F5.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const authApiMock = vi.hoisted(() => ({ logout: vi.fn(async () => undefined), login: vi.fn(), me: vi.fn() }))
vi.mock('../../services/api', () => ({ authApi: authApiMock }))

import { useAuthStore } from '../auth-store'
import { useTenantStore } from '../useTenantStore'
import { useWorkflowStore } from '../workflow-store'
import { TOKEN_REFRESHED_EVENT } from '../../lib/sessionEvents'

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  useAuthStore.setState({ token: null, user: null, loading: false, error: null, errorCode: null })
  useTenantStore.getState().exitImpersonation()
  useTenantStore.getState().setRole('viewer')
})

describe('login com uma sessão ainda aberta na aba', () => {
  it('encerra a anterior: logout no servidor, personificação, papel e fluxos', async () => {
    sessionStorage.setItem('archflow_token', 't-admin')
    useAuthStore.setState({ token: 't-admin' })
    useTenantStore.getState().setRole('superadmin')
    useTenantStore.getState().startImpersonation({ id: 'tenant_rio', name: 'Rio' } as never)
    useWorkflowStore.setState({ workflows: [{ id: 'wf-a' }] as never, workflowsStatus: 'loaded' })
    authApiMock.login.mockResolvedValue({ token: 't-viewer', refreshToken: 'r' })
    authApiMock.me.mockResolvedValue({ id: 'u-2', username: 'bia', email: '', roles: ['VIEWER'] })

    await useAuthStore.getState().login('bia@acme.com', 'senha-nova-123')

    expect(authApiMock.logout).toHaveBeenCalledTimes(1)
    expect(authApiMock.logout.mock.invocationCallOrder[0]).toBeLessThan(authApiMock.login.mock.invocationCallOrder[0])
    expect(useTenantStore.getState().impersonating).toBeNull()
    expect(sessionStorage.getItem('archflow_impersonate_tenant')).toBeNull()
    expect(useTenantStore.getState().currentRole).toBe('viewer')
    expect(useWorkflowStore.getState().workflows).toEqual([])
    expect(useAuthStore.getState().token).toBe('t-viewer')
  })

  it('sem sessão anterior, não chama o logout', async () => {
    authApiMock.login.mockResolvedValue({ token: 't-1', refreshToken: 'r' })
    authApiMock.me.mockResolvedValue({ id: 'u-1', username: 'admin', email: '', roles: ['ADMIN'] })

    await useAuthStore.getState().login('admin', 'admin123')

    expect(authApiMock.logout).not.toHaveBeenCalled()
    expect(useTenantStore.getState().currentRole).toBe('superadmin')
  })
})

describe('renovação do token relê o papel', () => {
  it('um VIEWER promovido a ADMIN vê o papel novo na próxima renovação', async () => {
    sessionStorage.setItem('archflow_token', 't-velho')
    useAuthStore.setState({ token: 't-velho', user: { id: 'u-1', username: 'bia', name: 'bia', email: '', roles: ['VIEWER'] } })
    authApiMock.me.mockResolvedValue({ id: 'u-1', username: 'bia', email: '', roles: ['ADMIN'] })

    sessionStorage.setItem('archflow_token', 't-novo')
    window.dispatchEvent(new Event(TOKEN_REFRESHED_EVENT))
    await vi.waitFor(() => expect(useTenantStore.getState().currentRole).toBe('superadmin'))

    expect(useAuthStore.getState().token).toBe('t-novo')
    expect(useAuthStore.getState().user?.roles).toEqual(['ADMIN'])
  })

  it('sem sessão no store (já saiu), o evento não faz nada', async () => {
    sessionStorage.setItem('archflow_token', 't-novo')

    window.dispatchEvent(new Event(TOKEN_REFRESHED_EVENT))

    expect(authApiMock.me).not.toHaveBeenCalled()
    expect(useAuthStore.getState().token).toBeNull()
  })
})
