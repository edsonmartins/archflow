/**
 * QA8 (RCHFLW-251) — sessão no `services/api`:
 * - o 401 (sessão que caiu) apaga também o papel e a personificação, como o logout: o próximo login na aba
 *   herdava o menu de admin e o X-Impersonate-Tenant, e o Visualizador levava 403 em tudo;
 * - cada renovação do token avisa o auth-store, que relê o papel (menu de Administração sem F5).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { api } from '../api'
import { TOKEN_REFRESHED_EVENT } from '../../lib/sessionEvents'

function jwt(expSeconds: number): string {
  const b64 = (v: object) => btoa(JSON.stringify(v)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
  return `${b64({ alg: 'HS256' })}.${b64({ sub: 'u', exp: expSeconds })}.x`
}

const fetchMock = vi.fn()

beforeEach(() => {
  sessionStorage.clear()
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  // Já no /login: o 401 não recarrega a página (jsdom não navega).
  window.history.replaceState(null, '', '/login')
})

afterEach(() => vi.unstubAllGlobals())

describe('401 encerra a sessão inteira na aba', () => {
  it('apaga tokens, papel e personificação', async () => {
    sessionStorage.setItem('archflow_token', jwt(Date.now() / 1000 + 3600))
    sessionStorage.setItem('archflow_refresh_token', 'r')
    sessionStorage.setItem('archflow_role', 'superadmin')
    sessionStorage.setItem('archflow_impersonate_tenant', 'tenant_rio')
    sessionStorage.setItem('archflow_impersonate_tenant_info', '{"id":"tenant_rio","name":"Rio"}')
    fetchMock.mockResolvedValue(new Response('', { status: 401 }))

    await expect(api.get('/workflows')).rejects.toThrow('Unauthorized')

    for (const chave of ['archflow_token', 'archflow_refresh_token', 'archflow_role', 'archflow_impersonate_tenant',
      'archflow_impersonate_tenant_info']) {
      expect(sessionStorage.getItem(chave)).toBeNull()
    }
  })
})

describe('renovação do token avisa o auth-store', () => {
  it('dispara o evento depois de gravar o token novo', async () => {
    const novo = jwt(Date.now() / 1000 + 3600)
    sessionStorage.setItem('archflow_token', jwt(Date.now() / 1000 + 10)) // vence dentro da margem
    sessionStorage.setItem('archflow_refresh_token', 'r')
    fetchMock.mockImplementation(async (url: string) => url.endsWith('/auth/refresh')
      ? new Response(JSON.stringify({ accessToken: novo, refreshToken: 'r2' }), { status: 200 })
      : new Response('[]', { status: 200 }))
    let tokenNoEvento: string | null = null
    const ouvir = () => { tokenNoEvento = sessionStorage.getItem('archflow_token') }
    window.addEventListener(TOKEN_REFRESHED_EVENT, ouvir)

    await api.get('/workflows')
    window.removeEventListener(TOKEN_REFRESHED_EVENT, ouvir)

    expect(tokenNoEvento).toBe(novo)
  })

  it('renovação recusada não dispara', async () => {
    sessionStorage.setItem('archflow_token', jwt(Date.now() / 1000 + 10))
    sessionStorage.setItem('archflow_refresh_token', 'r')
    fetchMock.mockImplementation(async (url: string) => url.endsWith('/auth/refresh')
      ? new Response('', { status: 401 })
      : new Response('[]', { status: 200 }))
    const ouvir = vi.fn()
    window.addEventListener(TOKEN_REFRESHED_EVENT, ouvir)

    await api.get('/workflows')
    window.removeEventListener(TOKEN_REFRESHED_EVENT, ouvir)

    expect(ouvir).not.toHaveBeenCalled()
  })
})
