/**
 * RCHFLW-96 — a personificação é da sessão de quem saiu. Sem encerrá-la no logout, o próximo login nesta aba
 * seguiria mandando X-Impersonate-Tenant do tenant anterior (o sessionStorage sobrevive ao logout).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const authApiMock = vi.hoisted(() => ({ logout: vi.fn(async () => undefined), login: vi.fn(), me: vi.fn() }))
vi.mock('../../services/api', () => ({ authApi: authApiMock }))

import { useAuthStore } from '../auth-store'
import { useTenantStore } from '../useTenantStore'

beforeEach(() => sessionStorage.clear())

describe('auth-store — logout encerra a personificação', () => {
  it('apaga o tenant personificado do store e do sessionStorage', async () => {
    useTenantStore.getState().setRole('superadmin')
    useTenantStore.getState().startImpersonation({ id: 'tenant_rio', name: 'Rio' } as never)
    expect(sessionStorage.getItem('archflow_impersonate_tenant')).toBe('tenant_rio')

    await useAuthStore.getState().logout()

    expect(useTenantStore.getState().impersonating).toBeNull()
    expect(sessionStorage.getItem('archflow_impersonate_tenant')).toBeNull()
    expect(sessionStorage.getItem('archflow_impersonate_tenant_info')).toBeNull()
  })
})

describe('auth-store — resposta do /auth/me de uma sessão que já acabou', () => {
  // O ProtectedRoute busca o usuário depois de um F5 (RCHFLW-144). Se o Sair acontece com o /auth/me no ar, a
  // resposta chegava depois do logout e regravava o usuário e o papel (superadmin) numa aba já sem sessão.
  it('o /auth/me que volta depois do logout não regrava usuário nem papel', async () => {
    let responder: (v: unknown) => void = () => {}
    authApiMock.me.mockReturnValueOnce(new Promise((r) => { responder = r }))
    sessionStorage.setItem('archflow_token', 't-1')
    useAuthStore.setState({ token: 't-1', user: null })

    const carregando = useAuthStore.getState().loadUser()
    await useAuthStore.getState().logout()
    responder({ id: 'u-1', username: 'admin', email: 'a@x', roles: ['ADMIN'] })
    await carregando

    expect(useAuthStore.getState().user).toBeNull()
    expect(useAuthStore.getState().token).toBeNull()
    expect(useAuthStore.getState().loading).toBe(false)
    expect(useTenantStore.getState().currentRole).toBe('viewer')
    expect(sessionStorage.getItem('archflow_role')).toBeNull()
  })

  it('na mesma sessão, o usuário e o papel são gravados', async () => {
    authApiMock.me.mockResolvedValueOnce({ id: 'u-1', username: 'admin', email: 'a@x', roles: ['ADMIN'] })
    useAuthStore.setState({ token: 't-1', user: null })

    await useAuthStore.getState().loadUser()

    expect(useAuthStore.getState().user?.username).toBe('admin')
    expect(useTenantStore.getState().currentRole).toBe('superadmin')
  })
})

describe('auth-store — recusa do login com código (RCHFLW-213)', () => {
  it('guarda o code da recusa para a tela traduzir; clearError limpa os dois', async () => {
    const recusa = Object.assign(new Error('Invalid username or password'), {
      status: 401, details: { error: 'Unauthorized', code: 'INVALID_CREDENTIALS', message: 'Invalid username or password' },
    })
    authApiMock.login.mockRejectedValueOnce(recusa)

    await expect(useAuthStore.getState().login('Joao.Silva@empresa.com.br', 'errada')).rejects.toBe(recusa)

    expect(useAuthStore.getState().errorCode).toBe('INVALID_CREDENTIALS')
    expect(useAuthStore.getState().error).toBe('Invalid username or password')
    useAuthStore.getState().clearError()
    expect(useAuthStore.getState().errorCode).toBeNull()
    expect(useAuthStore.getState().error).toBeNull()
  })

  it('erro sem código (rede, 500) fica sem code: a tela mostra a frase como veio', async () => {
    authApiMock.login.mockRejectedValueOnce(new Error('Failed to fetch'))

    await expect(useAuthStore.getState().login('admin', 'x')).rejects.toThrow('Failed to fetch')

    expect(useAuthStore.getState().errorCode).toBeNull()
    expect(useAuthStore.getState().error).toBe('Failed to fetch')
  })

  it('a frase traduzida existe nas duas línguas', async () => {
    const ptBR = (await import('../../i18n/locales/pt-BR.json')).default as any
    const en = (await import('../../i18n/locales/en.json')).default as any
    expect(ptBR.login.errors.INVALID_CREDENTIALS).toMatch(/^Usuário ou senha inválidos\./)
    // Sem revelar se a conta existe: o convidado que ainda não definiu a senha lê o que fazer (QA8, RCHFLW-251).
    expect(ptBR.login.errors.INVALID_CREDENTIALS).toContain('link do convite')
    expect(en.login.errors.INVALID_CREDENTIALS).toBeTruthy()
  })
})

describe('auth-store — logout limpa os fluxos de quem saiu (revisão do RCHFLW-208)', () => {
  it('a lista, o fluxo aberto e o status voltam ao início: o próximo login na aba não herda nem o total', async () => {
    const { useWorkflowStore } = await import('../workflow-store')
    useWorkflowStore.setState({
      workflows: [{ id: 'wf-a', name: 'Fluxo do usuário A' }] as never, currentWorkflow: { id: 'wf-a' } as never,
      workflowsStatus: 'loaded',
    })

    await useAuthStore.getState().logout()

    const st = useWorkflowStore.getState()
    expect(st.workflows).toEqual([])
    expect(st.currentWorkflow).toBeNull()
    expect(st.workflowsStatus).toBe('idle')
  })
})
