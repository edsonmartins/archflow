/**
 * Polimento QA8 (RCHFLW-254) da tela de bases de conhecimento: o cartão de trechos conta só o que a busca alcança,
 * "Nenhum trecho encontrado" só responde a uma busca feita, a resposta atrasada de uma base não entra na outra e as
 * datas saem no idioma da interface.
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

import KnowledgeBasesPage, { formatDate } from '../KnowledgeBasesPage'

let root: Root | null = null
let container: HTMLDivElement

const doc = (id: string, baseId: string, status: string, chunkCount: number) => ({
  id, knowledgeBaseId: baseId, fileId: `f-${id}`, status, chunkCount, error: null,
  createdAt: '2026-11-25T09:00:00Z', updatedAt: '2026-11-25T09:00:00Z',
})

beforeEach(() => {
  vi.clearAllMocks()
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
    { id: 'kb-2', tenantId: 't', workspaceId: null, name: 'Manuais', createdAt: '2026-11-26T09:00:00Z' },
  ])
  knowledgeApiMock.listDocuments.mockResolvedValue([])
  knowledgeApiMock.versions.mockResolvedValue([])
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

const abrirAba = async (nome: string) => {
  const aba = await waitFor(() => {
    const tab = [...container.querySelectorAll('[role="tab"]')].find(t => t.textContent?.includes(nome))
    expect(tab).toBeTruthy()
    return tab as HTMLElement
  })
  await act(async () => { fireEvent.click(aba) })
}

describe('KnowledgeBasesPage — polimento QA8 (RCHFLW-254)', () => {
  it('o cartão de trechos não soma documento fora da versão ativa do índice', async () => {
    knowledgeApiMock.listDocuments.mockResolvedValue([
      doc('d1', 'kb-1', 'READY', 3),
      doc('d2', 'kb-1', 'NOT_IN_ACTIVE_INDEX', 5),
    ])
    await render()

    const cartao = await waitFor(() => {
      const card = [...container.querySelectorAll('.af-stat')]
        .find(c => c.textContent?.includes('knowledge.hints.chunks')) as HTMLElement | undefined
      expect(card?.textContent).toContain('3')
      return card!
    })
    expect(cartao.textContent).not.toContain('8')
  })

  it('"Nenhum trecho encontrado" só depois de buscar, e some ao mudar a pergunta', async () => {
    knowledgeApiMock.search.mockResolvedValue([])
    await render()
    await abrirAba('knowledge.search')

    const campo = container.querySelector('input[placeholder="knowledge.queryPlaceholder"]') as HTMLInputElement
    await act(async () => { fireEvent.change(campo, { target: { value: 'f' } }) })
    expect(container.textContent).not.toContain('knowledge.noResults')

    await act(async () => { fireEvent.keyDown(campo, { key: 'Enter' }) })
    await waitFor(() => expect(container.textContent).toContain('knowledge.noResults'))

    await act(async () => { fireEvent.change(campo, { target: { value: 'fe' } }) })
    expect(container.textContent).not.toContain('knowledge.noResults')
  })

  it('a resposta atrasada da base anterior não substitui os documentos da base aberta', async () => {
    let liberarA: (docs: unknown[]) => void = () => {}
    knowledgeApiMock.listDocuments.mockImplementation((baseId: string) => baseId === 'kb-1'
      ? new Promise(resolve => { liberarA = resolve })
      : Promise.resolve([doc('b1', 'kb-2', 'READY', 2)]))
    await render()

    const baseB = [...container.querySelectorAll('button')].find(b => b.textContent?.includes('Manuais'))!
    await act(async () => { fireEvent.click(baseB) })
    await waitFor(() => expect(container.querySelector('[data-testid="knowledge-doc-b1"]')).not.toBeNull())

    await act(async () => { liberarA([doc('a1', 'kb-1', 'READY', 4)]) })
    expect(container.querySelector('[data-testid="knowledge-doc-a1"]')).toBeNull()
    expect(container.querySelector('[data-testid="knowledge-doc-b1"]')).not.toBeNull()
  })
})

describe('formatDate', () => {
  it('formata no idioma da interface, não no do navegador', () => {
    const quando = '2026-12-02T15:30:00Z'
    expect(formatDate(quando, 'en')).toBe(
      new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(quando)))
    expect(formatDate(quando, 'pt-BR')).toBe(
      new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(quando)))
    expect(formatDate(quando, 'en')).not.toBe(formatDate(quando, 'pt-BR'))
    expect(formatDate(null, 'en')).toBe('—')
  })
})
