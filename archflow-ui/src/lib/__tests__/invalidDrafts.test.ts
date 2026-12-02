/** QA8 ED-19: o registro de campos com texto inválido que o Salvar do editor consulta. */
import { describe, it, expect } from 'vitest'
import { limparRascunhoInvalido, marcarRascunhoInvalido, rascunhosInvalidos } from '../invalidDrafts'

describe('invalidDrafts', () => {
  it('marca, lista sem repetir rótulo e limpa', () => {
    marcarRascunhoInvalido('a', 'Perguntas (JSON)')
    marcarRascunhoInvalido('b', 'Perguntas (JSON)')
    marcarRascunhoInvalido('c', 'JSON schema')
    expect(rascunhosInvalidos()).toEqual(['Perguntas (JSON)', 'JSON schema'])
    for (const k of ['a', 'b', 'c']) limparRascunhoInvalido(k)
    expect(rascunhosInvalidos()).toEqual([])
  })
})
