/**
 * RCHFLW-306: as ações da linha no espelho acessível da `VxTable` (os `<button>` que a `colunaAcoes` põe no `<table>`
 * visualmente escondido) chamam o mesmo `onIconClick` do ícone desenhado — uma vez por clique, sem virar também o
 * clique da linha. E o canvas continua respondendo do jeito dele: ícone → `onIconClick`, resto da célula →
 * `onRowClick`.
 *
 * Aqui o navegador "não é jsdom" e a VTable é um dublê que guarda os ouvintes — é a tabela como ela nasce no
 * navegador, com canvas e espelho ao mesmo tempo.
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { fireEvent, within } from '@testing-library/dom'

const tabelas = vi.hoisted(() => {
  // A VxTable decide ao carregar se há canvas (jsdom não tem): aqui ela precisa criar a tabela.
  Object.defineProperty(window.navigator, 'userAgent', { value: 'Mozilla/5.0 (X11; Linux) Chrome/130',
    configurable: true })
  return [] as { handlers: Record<string, (a: unknown) => void> }[]
})
vi.mock('@visactor/vtable', () => {
  class ListTable {
    handlers: Record<string, (a: unknown) => void> = {}
    constructor() { tabelas.push(this) }
    on(evento: string, fn: (a: unknown) => void) { this.handlers[evento] = fn }
    updateOption() {}
    setRowHeight() {}
    resize() {}
    release() {}
  }
  class Nada { addChild() {} }
  return { ListTable, registerProgressBarCell: () => {}, CustomLayout: { Group: Nada, Text: Nada, Tag: Nada } }
})
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' } }),
}))

import { VxTable, colunaAcoes, type VxColumn } from '..'

const REGISTROS = [{ id: 'a', nome: 'Alfa' }, { id: 'b', nome: 'Beta' }]
const COLUNAS: VxColumn[] = [
  { field: 'nome', title: 'Nome' },
  colunaAcoes([
    { nome: 'enter', icone: 'external', rotulo: 'Entrar', mostrar: (r) => r.id === 'a' },
    { nome: 'edit', icone: 'pencil', rotulo: 'Editar' },
  ]),
]

let root: Root | null = null
let container: HTMLDivElement
const onIconClick = vi.fn()
const onRowClick = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  tabelas.length = 0
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  ;(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    dispatchEvent: () => false,
  })) as any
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
    root!.render(h(MantineProvider, { env: 'test' }, h(VxTable, {
      legenda: 'Tabela', records: REGISTROS, columns: COLUNAS, onIconClick, onRowClick,
      testid: 'tabela', rowTestId: (r: Record<string, unknown>) => `linha-${r.id}`,
    })))
  })
  expect(tabelas).toHaveLength(1)
  return within(container)
}

describe('VxTable — ações da linha no espelho acessível (RCHFLW-306)', () => {
  it('o botão do espelho chama onIconClick uma vez, com a ação, o registro e o índice, e não vira clique da linha',
    async () => {
      const ui = await render()

      await act(async () => {
        fireEvent.click(within(ui.getByTestId('linha-b')).getByRole('button', { name: 'Editar' }))
      })

      expect(onIconClick).toHaveBeenCalledTimes(1)
      expect(onIconClick).toHaveBeenCalledWith('edit', REGISTROS[1], 1)
      expect(onRowClick).not.toHaveBeenCalled()
    })

  it('cada ação vira um botão só nas linhas em que ela vale (mostrar)', async () => {
    const ui = await render()

    const botoes = (id: string) =>
      within(ui.getByTestId(`linha-${id}`)).queryAllByRole('button').map((b) => b.textContent)
    expect(botoes('a')).toEqual(['Entrar', 'Editar'])
    expect(botoes('b')).toEqual(['Editar'])

    await act(async () => {
      fireEvent.click(within(ui.getByTestId('linha-a')).getByRole('button', { name: 'Entrar' }))
    })
    expect(onIconClick).toHaveBeenCalledTimes(1)
    expect(onIconClick).toHaveBeenCalledWith('enter', REGISTROS[0], 0)
  })

  it('o canvas segue igual: ícone → onIconClick, resto da célula → onRowClick, um de cada por clique', async () => {
    await render()
    const clicar = tabelas[0].handlers.click_cell

    // A linha 0 da VTable é o cabeçalho: o registro 0 está na linha 1.
    await act(async () => { clicar({ col: 1, row: 1, targetIcon: { name: 'enter' } }) })
    expect(onIconClick).toHaveBeenCalledTimes(1)
    expect(onIconClick).toHaveBeenCalledWith('enter', REGISTROS[0], 0)
    expect(onRowClick).not.toHaveBeenCalled()

    await act(async () => { clicar({ col: 0, row: 2 }) })
    expect(onRowClick).toHaveBeenCalledTimes(1)
    expect(onRowClick).toHaveBeenCalledWith(REGISTROS[1], 1, 'nome')
    expect(onIconClick).toHaveBeenCalledTimes(1)
  })

  it('a linha do espelho também abre o registro, como o clique na linha do canvas', async () => {
    const ui = await render()

    await act(async () => { fireEvent.click(ui.getByTestId('linha-a')) })

    expect(onRowClick).toHaveBeenCalledTimes(1)
    expect(onRowClick).toHaveBeenCalledWith(REGISTROS[0], 0)
    expect(onIconClick).not.toHaveBeenCalled()
  })
})
