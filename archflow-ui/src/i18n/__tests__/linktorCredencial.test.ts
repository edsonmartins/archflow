/**
 * Revisão QA10 do RCHFLW-255: a frase de LINKTOR_BAD_CREDENTIAL dava "acento ou espaço no meio" como causa, mas o
 * cliente HTTP do Java aceita os dois — a chave vai, o Linktor responde 401 e a tela mostra "unauthorized", não esta
 * frase. Só caractere acima de U+00FF ou de controle não cabe no cabeçalho; os exemplos da frase são esses, conferidos
 * um a um contra o cliente real no LinktorHttpClientContratoTest.
 */
import { describe, it, expect } from 'vitest'
import ptBR from '../locales/pt-BR.json'
import en from '../locales/en.json'

describe('frase de LINKTOR_BAD_CREDENTIAL', () => {
  it.each([
    ['pt-BR', ptBR.linktor.inbox.errors.badCredential],
    ['en', en.linktor.inbox.errors.badCredential],
  ])('%s: os exemplos são caracteres que o cabeçalho HTTP recusa, e não acento nem espaço', (_, frase) => {
    expect(frase).not.toMatch(/acento|accent|espaço|space/i)
    expect(frase).toContain('"…"')
    expect(frase).toContain('emoji')
    expect(frase).toContain('“ ”')
  })
})
