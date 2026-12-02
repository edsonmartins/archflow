/** QA8 CP-19: a busca global não achava "Ação" digitando "acao". */
import { describe, it, expect } from 'vitest'
import { filtroSemAcento, semAcento } from '../GlobalSearch'

describe('busca global sem acento', () => {
  it('normaliza acento e caixa', () => {
    expect(semAcento(' Ação de Teste ')).toBe('acao de teste')
  })

  it('acha pelo rótulo e pelas palavras-chave, rótulo primeiro, mantendo os grupos', () => {
    const dados = [
      { group: 'Fluxos', actions: [{ id: 'a', label: 'qa8 Ação de teste' }, { id: 'b', label: 'Outro' }] },
      { group: 'Execuções', actions: [{ id: 'c', label: 'exec-1', keywords: ['FAILED', 'Falhou'] }] },
    ]
    expect(filtroSemAcento('acao', dados)).toEqual([
      { group: 'Fluxos', actions: [{ id: 'a', label: 'qa8 Ação de teste', group: 'Fluxos' }] },
    ])
    expect(filtroSemAcento('falhou', dados)).toEqual([
      { group: 'Execuções', actions: [{ id: 'c', label: 'exec-1', keywords: ['FAILED', 'Falhou'], group: 'Execuções' }] },
    ])
  })
})
