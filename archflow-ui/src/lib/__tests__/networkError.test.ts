/**
 * RCHFLW-241: com o servidor fora do ar, os alertas mostravam "Failed to fetch", cru e em inglês.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { api } from '../../services/api'
import { tenantApi } from '../../services/admin-api'
import i18n from '../../i18n'  // inicializa a instância padrão do i18next, a que networkError usa
import { isNetworkError } from '../networkError'

afterEach(() => vi.unstubAllGlobals())

describe('falha de rede vira a frase do idioma da UI', () => {
  it('nos dois clientes', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    for (const chamada of [api.get('/workflows'), tenantApi.suspend('t-1')]) {
      const erro = await chamada.catch((e: unknown) => e)
      expect(isNetworkError(erro)).toBe(true)
      expect((erro as Error).message).toBe(i18n.t('errors.serverUnreachable'))
      expect((erro as Error).message).not.toContain('Failed to fetch')
    }
  })
})
