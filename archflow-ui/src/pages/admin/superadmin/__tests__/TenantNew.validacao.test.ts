/** RCHFLW-241: o formulário de tenant aceitava "Loja Beta!" e "beta@", e sugeria id com acento. */
import { describe, it, expect } from 'vitest'
import { emailValido, idDoTenantValido, sugerirIdDoTenant } from '../../../../lib/tenantForm'

describe('TenantNew — validação', () => {
  it('sugere id sem acento nem pontuação', () => {
    expect(sugerirIdDoTenant('qa8-AU-Ação Têxtil 54794')).toBe('qa8-au-acao_textil_54794')
    expect(sugerirIdDoTenant('Loja Beta!')).toBe('loja_beta')
  })

  it('id e e-mail na mesma regra do servidor', () => {
    expect(idDoTenantValido('loja_beta')).toBe(true)
    expect(idDoTenantValido('Loja Beta!')).toBe(false)
    expect(idDoTenantValido('')).toBe(false)
    expect(emailValido('beta@loja.com')).toBe(true)
    expect(emailValido('beta@')).toBe(false)
    expect(emailValido('a'.repeat(250) + '@x.com')).toBe(false)
  })
})
