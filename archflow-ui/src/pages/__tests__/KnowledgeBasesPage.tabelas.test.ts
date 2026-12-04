/**
 * As tabelas (canvas da VTable) da tela de bases de conhecimento:
 * - RCHFLW-273: a mensagem de erro do documento saía cortada na linha e não tinha tooltip com o texto inteiro — a
 *   célula é desenhada à mão (`customLayout`), e o tooltip de texto cortado da VTable só vale para o que ela desenha;
 * - RCHFLW-286: na aba Versões do índice, em 1600 px, os dois ids por inteiro empurravam a tabela — "Criada" cortava a
 *   hora e o Restaurar só aparecia rolando na horizontal.
 *
 * O jsdom não desenha canvas e a `VxTable` nem cria a tabela nele; aqui a VTable é um dublê que guarda as opções e os
 * ouvintes, e o navegador "não é jsdom" — é o que a tabela de verdade recebe.
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { entrarComo } from '../../lib/__tests__/papeisDeTeste'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { MantineProvider } from '@mantine/core'
import { fireEvent, waitFor } from '@testing-library/dom'

interface TabelaFalsa {
  options: { columns: Record<string, unknown>[]; rightFrozenColCount?: number }
  handlers: Record<string, (a: unknown) => void>
  showTooltip: ReturnType<typeof vi.fn>
}

const tabelas = vi.hoisted(() => {
  // A VxTable decide ao carregar se há canvas (jsdom não tem): aqui ela precisa criar a tabela.
  Object.defineProperty(window.navigator, 'userAgent', { value: 'Mozilla/5.0 (X11; Linux) Chrome/130',
    configurable: true })
  return [] as TabelaFalsa[]
})
vi.mock('@visactor/vtable', () => {
  class ListTable {
    options: unknown
    handlers: Record<string, (a: unknown) => void> = {}
    showTooltip = vi.fn()
    theme = { tooltipStyle: { maxWidth: 400 } }
    constructor(_el: unknown, options: unknown) {
      this.options = options
      tabelas.push(this as unknown as TabelaFalsa)
    }
    on(evento: string, fn: (a: unknown) => void) { this.handlers[evento] = fn }
    updateOption(options: unknown) { this.options = options }
    setRowHeight() {}
    resize() {}
    release() {}
    getCellRangeRelativeRect() { return { left: 0, top: 0, right: 100, bottom: 40, width: 100, height: 40 } }
  }
  class Nada { addChild() {} }
  return { ListTable, registerProgressBarCell: () => {}, CustomLayout: { Group: Nada, Text: Nada, Tag: Nada } }
})

const knowledgeApiMock = vi.hoisted(() => ({
  listBases: vi.fn(), createBase: vi.fn(), listDocuments: vi.fn(), getFile: vi.fn(),
  upload: vi.fn(), ingest: vi.fn(), getJob: vi.fn(), search: vi.fn(), versions: vi.fn(),
  rollback: vi.fn(),
}))
// t estável: loadDetail depende dele, e um t novo a cada render recarregaria em laço.
const i18n = vi.hoisted(() => ({
  t: (k: string, o?: { defaultValue?: string }) => o?.defaultValue ?? k,
  i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' },
}))
vi.mock('react-i18next', () => ({ useTranslation: () => i18n }))
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn(), hide: vi.fn() } }))
vi.mock('../../services/knowledge-api', () => ({ knowledgeApi: knowledgeApiMock }))

import KnowledgeBasesPage from '../KnowledgeBasesPage'
import { dicaDaCelula, type VxColumn } from '../../components/VTable/VxTable'

let root: Root | null = null
let container: HTMLDivElement

beforeEach(() => {
  vi.clearAllMocks()
  tabelas.length = 0
  entrarComo('DESIGNER')
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  ;(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    dispatchEvent: () => false,
  })) as any
  knowledgeApiMock.listBases.mockResolvedValue([
    { id: 'kb-1', tenantId: 't', workspaceId: null, name: 'Políticas', createdAt: '2026-11-25T09:00:00Z' },
  ])
  knowledgeApiMock.listDocuments.mockResolvedValue([
    { id: 'd1', knowledgeBaseId: 'kb-1', fileId: 'f-d1', status: 'FAILED', chunkCount: 0,
      error: 'Text document is not valid UTF-8', createdAt: '2026-11-25T09:00:00Z', updatedAt: '2026-11-25T09:00:00Z' },
    { id: 'd2', knowledgeBaseId: 'kb-1', fileId: 'f-d2', status: 'READY', chunkCount: 3,
      error: null, createdAt: '2026-11-25T09:00:00Z', updatedAt: '2026-11-25T09:00:00Z' },
  ])
  knowledgeApiMock.versions.mockResolvedValue([
    { id: '7f9c2b1e-4d3a-4e8f-9b2c-1a2b3c4d5e6f', baseId: 'kb-1', basedOnVersionId: null, status: 'INACTIVE',
      createdAt: '2026-12-04T09:41:00Z', activatedAt: '2026-12-04T09:41:00Z' },
    { id: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d', baseId: 'kb-1',
      basedOnVersionId: '7f9c2b1e-4d3a-4e8f-9b2c-1a2b3c4d5e6f', status: 'ACTIVE',
      createdAt: '2026-12-04T10:02:00Z', activatedAt: '2026-12-04T10:02:00Z' },
  ])
  knowledgeApiMock.getFile.mockRejectedValue(new Error('sem metadados'))
})

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = null
  container?.remove()
})

async function render() {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(h(MantineProvider, null, h(MemoryRouter, null, h(KnowledgeBasesPage))))
  })
  await waitFor(() => expect(knowledgeApiMock.listDocuments).toHaveBeenCalled())
}

const tabelaCom = (campo: string) => waitFor(() => {
  const tabela = tabelas.find(t => t.options.columns.some(c => c.field === campo))
  expect(tabela).toBeTruthy()
  return tabela!
})

describe('Bases de conhecimento — tabelas (RCHFLW-273, RCHFLW-286)', () => {
  it('RCHFLW-273: passar o mouse no arquivo que falhou mostra a mensagem de erro inteira; no que está pronto, nada',
    async () => {
      await render()
      const documentos = await tabelaCom('chunks')
      expect(documentos.options.columns.every(c => !('dica' in c))).toBe(true)

      act(() => { documentos.handlers.mouseenter_cell({ col: 0, row: 1 }) })
      expect(documentos.showTooltip).toHaveBeenCalledTimes(1)
      expect(documentos.showTooltip).toHaveBeenCalledWith(0, 1, expect.objectContaining({
        content: 'knowledge.docErrors.notUtf8',
        referencePosition: expect.objectContaining({ placement: 'bottom' }),
      }))

      act(() => { documentos.handlers.mouseenter_cell({ col: 0, row: 2 }) })
      act(() => { documentos.handlers.mouseenter_cell({ col: 1, row: 1 }) })
      expect(documentos.showTooltip).toHaveBeenCalledTimes(1)
    })

  it('RCHFLW-286: na aba Versões a data cabe inteira, os ids têm teto e o Restaurar fica preso à direita',
    async () => {
      await render()
      const aba = await waitFor(() => {
        const tab = [...container.querySelectorAll('[role="tab"]')]
          .find(t => t.textContent?.includes('knowledge.versions'))
        expect(tab).toBeTruthy()
        return tab as HTMLElement
      })
      await act(async () => { fireEvent.click(aba) })

      const versoes = await tabelaCom('basedOnVersionId')
      const coluna = (campo: string) => versoes.options.columns.find(c => c.field === campo)!
      expect(versoes.options.rightFrozenColCount).toBe(1)
      expect(coluna('createdAt').width).toBe('auto')
      expect(coluna('id').maxWidth).toBe(200)
      expect(coluna('basedOnVersionId').maxWidth).toBe(200)
    })
})

describe('dicaDaCelula', () => {
  const colunas: VxColumn[] = [
    { field: 'a', title: 'A', dica: (r) => (r.erro ? String(r.erro) : undefined) },
    { field: 'b', title: 'B' },
  ]
  it('o texto da coluna para a linha, nunca para o cabeçalho, e nada para texto vazio', () => {
    const registros = [{ erro: 'falhou por completo' }, { erro: '   ' }, {}]
    expect(dicaDaCelula(colunas, registros, 0, 1)).toBe('falhou por completo')
    expect(dicaDaCelula(colunas, registros, 0, 0)).toBeUndefined()
    expect(dicaDaCelula(colunas, registros, 0, 2)).toBeUndefined()
    expect(dicaDaCelula(colunas, registros, 0, 3)).toBeUndefined()
    expect(dicaDaCelula(colunas, registros, 1, 1)).toBeUndefined()
    expect(dicaDaCelula(colunas, registros, 0, 9)).toBeUndefined()
  })
})
