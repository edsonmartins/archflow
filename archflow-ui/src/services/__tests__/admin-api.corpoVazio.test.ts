/**
 * RCHFLW-257: suspender/ativar/excluir tenant e ligar/desligar modelo global respondem 200 SEM corpo. O
 * cliente tentava ler JSON, lançava "Unexpected end of JSON input" e a tela mostrava erro e o estado antigo
 * embora o servidor já tivesse gravado.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { globalConfigApi, tenantApi } from '../admin-api'
import { api } from '../api'

afterEach(() => {
  vi.unstubAllGlobals()
})

function okSemCorpo() {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 200 })))
}

describe('200 sem corpo é sucesso, não erro de JSON', () => {
  it('suspender, ativar e excluir tenant', async () => {
    okSemCorpo()
    await expect(tenantApi.suspend('t-1')).resolves.toBeUndefined()
    await expect(tenantApi.activate('t-1')).resolves.toBeUndefined()
    await expect(tenantApi.delete('t-1')).resolves.toBeUndefined()
  })

  it('ligar/desligar modelo global', async () => {
    okSemCorpo()
    await expect(globalConfigApi.toggleModel('google/gemini-1.0-pro', false)).resolves.toBeUndefined()
  })

  it('o cliente geral também', async () => {
    okSemCorpo()
    await expect(api.post('/qualquer', {})).resolves.toBeUndefined()
  })

  it('corpo JSON continua sendo lido', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([{ id: 'm' }]), { status: 200 })))
    await expect(globalConfigApi.getModels()).resolves.toEqual([{ id: 'm' }])
  })
})
