/** RCHFLW-232: o ADMIN de um tenant cliente não vê as telas da plataforma (tenants, Configuração global). */
import { describe, it, expect } from 'vitest'
import { mapRolesToUserRole } from '../auth-store'

describe('papel da UI pelo papel e pelo tenant do token', () => {
  it('ADMIN do tenant padrão (ou sem a claim) é o superadmin; de um tenant cliente, tenant_admin', () => {
    expect(mapRolesToUserRole(['ADMIN'], null)).toBe('superadmin')
    expect(mapRolesToUserRole(['ROLE_ADMIN'], '__default__')).toBe('superadmin')
    expect(mapRolesToUserRole(['ADMIN'], 'acme')).toBe('tenant_admin')
    expect(mapRolesToUserRole(['SUPERADMIN'], 'acme')).toBe('superadmin')
    expect(mapRolesToUserRole(['DESIGNER'], 'acme')).toBe('editor')
  })
})
