/** QA8 (RCHFLW-251): convite vencido aparece como vencido, não como "Convite pendente" com data passada. */
import { describe, it, expect } from 'vitest'
import { statusExibido } from '../statusDoConvite'

const AGORA = Date.parse('2026-12-02T12:00:00Z')

describe('statusExibido', () => {
  it('convite com prazo passado → expired', () => {
    expect(statusExibido({ status: 'invited', invitationExpiresAt: '2026-11-28T12:00:00Z' }, AGORA)).toBe('expired')
  })

  it('convite no prazo → invited', () => {
    expect(statusExibido({ status: 'invited', invitationExpiresAt: '2026-12-05T12:00:00Z' }, AGORA)).toBe('invited')
  })

  it('sem prazo, data ilegível ou usuário ativo: o status do servidor', () => {
    expect(statusExibido({ status: 'invited', invitationExpiresAt: null }, AGORA)).toBe('invited')
    expect(statusExibido({ status: 'invited', invitationExpiresAt: 'ontem' }, AGORA)).toBe('invited')
    expect(statusExibido({ status: 'active', invitationExpiresAt: '2026-11-28T12:00:00Z' }, AGORA)).toBe('active')
  })
})
