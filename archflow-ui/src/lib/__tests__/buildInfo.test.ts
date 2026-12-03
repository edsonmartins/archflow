import { describe, it, expect } from 'vitest'
import { rotuloDaVersao } from '../buildInfo'

describe('rótulo da versão (QA8 RCHFLW-256)', () => {
  it('release, main e dev', () => {
    expect(rotuloDaVersao({ version: '1.6.0', revision: 'abc1234' })).toBe('v1.6.0')
    expect(rotuloDaVersao({ version: 'v1.6.0' })).toBe('v1.6.0')
    expect(rotuloDaVersao({ version: '', revision: 'abc1234' })).toBe('main · abc1234')
    expect(rotuloDaVersao(undefined)).toBe('dev')
  })
})
