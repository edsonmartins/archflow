/**
 * RCHFLW-241: erro que escapa de uma rota. Com o servidor fora do ar (ou um build novo publicado com a aba
 * aberta), abrir uma tela ainda não carregada falhava no import do pedaço dela e o roteador mostrava a tela crua
 * "Unexpected Application Error! … Hey developer". Agora há uma tela do app, com Recarregar.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { MantineProvider } from '@mantine/core'
import { within } from '@testing-library/dom'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' } }),
}))

import RouteErrorPage, { isChunkLoadError } from '../RouteErrorPage'

let root: Root | null = null
let container: HTMLDivElement

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = null
  container?.remove()
  vi.restoreAllMocks()
})

async function abrirTelaQueFalhaCom(erro: Error) {
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    dispatchEvent: () => false,
  })) as any
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const Quebrada = () => { throw erro }
  const router = createMemoryRouter([{ path: '*', element: h(Quebrada), errorElement: h(RouteErrorPage) }])
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => { root!.render(h(MantineProvider, null, h(RouterProvider, { router }))) })
  return within(container)
}

describe('RouteErrorPage', () => {
  it('pedaço da tela que não carregou: diz isso e oferece recarregar, sem a tela crua do roteador', async () => {
    const ui = await abrirTelaQueFalhaCom(
      new TypeError('Failed to fetch dynamically imported module: http://localhost/assets/TenantList-abc.js'))

    const tela = ui.getByTestId('route-error')
    expect(tela.getAttribute('data-kind')).toBe('chunk')
    expect(ui.getByText('common.screenLoadFailedTitle')).toBeTruthy()
    expect(ui.getByRole('button', { name: 'common.reloadPage' })).toBeTruthy()
    expect(container.textContent).not.toContain('Unexpected Application Error')
    expect(container.textContent).not.toContain('dynamically imported module')
  })

  it('outro erro de tela: mensagem genérica, também com recarregar', async () => {
    const ui = await abrirTelaQueFalhaCom(new Error('x is undefined'))

    expect(ui.getByTestId('route-error').getAttribute('data-kind')).toBe('other')
    expect(ui.getByText('common.screenCrashedTitle')).toBeTruthy()
    expect(container.textContent).not.toContain('x is undefined')
  })

  it('reconhece as frases de falha de import dos navegadores', () => {
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: /a.js'))).toBe(true)
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true)
    expect(isChunkLoadError(new TypeError('error loading dynamically imported module'))).toBe(true)
    expect(isChunkLoadError(new Error('x is undefined'))).toBe(false)
  })
})
