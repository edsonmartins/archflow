/**
 * QA8: a página do Copilot mandava usar a barra do canto inferior direito, mas o chat só é montado para quem tem
 * workflow:execute (AppCopilotSidebar). Sem ela, a página avisa por que o chat não aparece.
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { within } from '@testing-library/dom'
import { entrarComo } from '../../lib/__tests__/papeisDeTeste'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' } }),
}))

import CopilotAssistantPage from '../CopilotAssistantPage'

let root: Root | null = null
let container: HTMLDivElement

beforeEach(() => {
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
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
  await act(async () => { root!.render(h(MantineProvider, null, h(CopilotAssistantPage))) })
  return within(container)
}

describe('Página do Copilot — quem não tem o chat (QA8)', () => {
  it('VIEWER: avisa que o chat não aparece para o papel', async () => {
    entrarComo('VIEWER')
    const ui = await render()
    expect(ui.getByTestId('copilot-no-access').textContent).toContain('copilot.noAccess')
  })

  it('EXECUTOR: tem o chat, sem aviso', async () => {
    entrarComo('EXECUTOR')
    const ui = await render()
    expect(ui.queryByTestId('copilot-no-access')).toBeNull()
  })
})
