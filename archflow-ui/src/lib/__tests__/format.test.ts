import { describe, expect, it } from 'vitest'
import { formatDuration } from '../format'

describe('formatDuration', () => {
    it('mantém ms, segundos e minutos', () => {
        expect(formatDuration(null)).toBe('—')
        expect(formatDuration(950)).toBe('950ms')
        expect(formatDuration(8_500)).toBe('8.5s')
        expect(formatDuration(65_000)).toBe('1m 5s')
    })

    it('não escreve "60s" no arredondamento', () => {
        expect(formatDuration(59_700)).toBe('1m 0s')
        expect(formatDuration(119_600)).toBe('2m 0s')
    })

    it('acima de uma hora usa horas e minutos (QA8: era "273m 7s")', () => {
        expect(formatDuration((273 * 60 + 7) * 1000)).toBe('4h 33m')
        expect(formatDuration(3_600_000)).toBe('1h 0m')
    })

    it('acima de um dia usa dias e horas', () => {
        expect(formatDuration(25 * 3_600_000)).toBe('1d 1h')
    })
})
