import { describe, expect, it } from 'vitest'
import { proposalSummary } from '../proposalSummary'

describe('proposalSummary (QA8, RCHFLW-253)', () => {
    it('texto vira uma linha só', () => {
        expect(proposalSummary('Olá,\n\n  cliente')).toBe('Olá, cliente')
    })
    it('objeto mostra os campos simples', () => {
        expect(proposalSummary({ valor: 800, cliente: 'ACME', itens: [1, 2] })).toBe('valor: 800 · cliente: ACME')
    })
    it('sem campo simples, o JSON compacto', () => {
        expect(proposalSummary({ itens: [1, 2] })).toBe('{"itens":[1,2]}')
        expect(proposalSummary([1, 2])).toBe('[1,2]')
    })
    it('corta em max e ignora vazio', () => {
        expect(proposalSummary('a'.repeat(200), 10)).toBe('aaaaaaaaa…')
        expect(proposalSummary(null)).toBeNull()
        expect(proposalSummary('   ')).toBeNull()
    })
})
