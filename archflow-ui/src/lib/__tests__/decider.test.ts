/** QA8 EX-11: a recusa pelo prazo aparecia como "system:timeout". */
import { describe, it, expect } from 'vitest'
import { quemDecidiu } from '../decider'

describe('quemDecidiu', () => {
  const t = (k: string) => k
  it('o decisor automático do prazo ganha nome; pessoas aparecem como são', () => {
    expect(quemDecidiu('system:timeout', t)).toBe('approvals.detail.decidedByTimeout')
    expect(quemDecidiu('alice', t)).toBe('alice')
    expect(quemDecidiu(null, t)).toBe('—')
  })
})
