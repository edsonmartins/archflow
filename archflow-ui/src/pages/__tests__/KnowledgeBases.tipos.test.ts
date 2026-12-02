/**
 * RCHFLW-212/213: a base de conhecimento recusa, antes de enviar, o que a ingestão não lê — pela mesma regra dos
 * extratores do servidor (texto, Markdown, PDF, DOCX) — e o erro de tipo gravado num documento antigo aparece em
 * português.
 */
import { describe, it, expect, vi } from 'vitest'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'pt-BR' } }) }))

import { erroDoDocumento, tipoSuportado } from '../KnowledgeBasesPage'
import ptBR from '../../i18n/locales/pt-BR.json'

describe('tipoSuportado — a regra dos extratores', () => {
  it.each([
    ['politica.txt', 'text/plain'], ['notas.md', ''], ['guia.MARKDOWN', 'application/octet-stream'],
    ['contrato.pdf', 'application/pdf'], ['manual.docx', ''], ['sem-extensao', 'text/csv'],
  ])('%s (%s) entra', (name, type) => {
    expect(tipoSuportado({ name, type })).toBe(true)
  })

  it.each([
    ['foto.png', 'image/png'], ['planilha.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ['antigo.doc', 'application/msword'], ['video.mp4', 'video/mp4'],
  ])('%s (%s) é recusado antes do envio', (name, type) => {
    expect(tipoSuportado({ name, type })).toBe(false)
  })
})

describe('erroDoDocumento', () => {
  const t = (k: string, o?: Record<string, unknown>) => `${k}:${JSON.stringify(o ?? {})}`

  it('tipo não suportado vira a frase traduzida, com o tipo', () => {
    expect(erroDoDocumento('Unsupported document type: image/png', t))
      .toBe('knowledge.unsupportedTypeOf:{"type":"image/png"}')
    expect((ptBR as any).knowledge.unsupportedTypeOf).toContain('{{type}}')
  })

  it('RCHFLW-239: os erros dos extratores viram frases traduzidas', () => {
    expect(erroDoDocumento('Text document is not valid UTF-8', t)).toBe('knowledge.docErrors.notUtf8:{}')
    expect(erroDoDocumento('Encrypted PDF documents are not supported', t)).toBe('knowledge.docErrors.encryptedPdf:{}')
    expect(erroDoDocumento('Could not extract text from PDF', t)).toBe('knowledge.docErrors.pdfUnreadable:{}')
    expect(erroDoDocumento('Could not extract text from DOCX', t)).toBe('knowledge.docErrors.docxUnreadable:{}')
    expect(erroDoDocumento('Document contains no text', t)).toBe('knowledge.docErrors.noText:{}')
    expect(erroDoDocumento('PDF exceeds the limit of 200 pages', t)).toBe('knowledge.docErrors.tooManyPages:{"max":"200"}')
    expect(erroDoDocumento('Extracted document exceeds 500000 characters', t))
      .toMatch(/^knowledge\.docErrors\.tooManyCharacters:/)
    for (const chave of ['notUtf8', 'encryptedPdf', 'pdfUnreadable', 'docxUnreadable', 'noText', 'tooManyCharacters',
      'tooManyPages']) {
      expect((ptBR as any).knowledge.docErrors[chave]).toBeTruthy()
    }
  })

  it('outros erros aparecem como vieram', () => {
    expect(erroDoDocumento('disk full', t)).toBe('disk full')
  })
})
