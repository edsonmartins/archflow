/**
 * RCHFLW-287: com a interface em português, o seletor de persona do Voz mostrava as personas do servidor em inglês
 * ("Order Tracking", "Customer Support"…) — só a lista de reserva, usada quando o servidor não responde, era traduzida.
 * Agora a do servidor é traduzida pelo id; uma persona sem tradução (de um plugin) segue com o rótulo como veio.
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { MantineProvider } from '@mantine/core'
import { fireEvent, waitFor, within } from '@testing-library/dom'
import { entrarComo } from '../../lib/__tests__/papeisDeTeste'
import ptBR from '../../i18n/locales/pt-BR.json'

// O t de verdade só no que importa aqui: a chave procurada no pt-BR, senão o defaultValue, senão a própria chave.
const traduz = vi.hoisted(() => ({ dicionario: {} as Record<string, unknown> }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string, o?: { defaultValue?: string }) => {
      const achado = k.split('.').reduce<unknown>((no, parte) =>
        (no && typeof no === 'object' ? (no as Record<string, unknown>)[parte] : undefined), traduz.dicionario)
      return typeof achado === 'string' ? achado : o?.defaultValue ?? k
    },
    i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' },
  }),
}))
vi.mock('../../services/workflow-config-api', () => ({
  workflowConfigApi: {
    getPersonas: vi.fn(async () => [
      { id: 'order_tracking', label: 'Order Tracking', description: '', promptId: 'prompts/order_tracking' },
      { id: 'customer_support', label: 'Customer Support', description: '', promptId: 'prompts/customer_support' },
      { id: 'plugin_x', label: 'Plugin X', description: '', promptId: 'prompts/plugin_x' },
    ]),
  },
}))
vi.mock('../../services/realtime-client', () => ({
  RealtimeClient: class { onStatus() { return () => {} } onMessage() { return () => {} } },
  realtimeTenantId: () => 't',
}))

import VoicePlaygroundPage from '../VoicePlaygroundPage'

let root: Root | null = null
let container: HTMLDivElement

beforeEach(() => {
  traduz.dicionario = ptBR as unknown as Record<string, unknown>
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  ;(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    dispatchEvent: () => false,
  })) as any
  Element.prototype.scrollIntoView ??= () => {}
  Element.prototype.scrollTo ??= function () {}
  entrarComo('EXECUTOR')
})

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = null
  container?.remove()
})

describe('Voz — personas do servidor no idioma da interface (RCHFLW-287)', () => {
  it('traduz as personas do servidor pelo id; a sem tradução segue com o rótulo do servidor', async () => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
      root!.render(h(MantineProvider, { env: 'test' }, h(MemoryRouter, null, h(VoicePlaygroundPage))))
    })
    const ui = within(container)

    await act(async () => { fireEvent.click(ui.getByTestId('voice-persona')) })
    const opcoes = await waitFor(() => {
      const nomes = within(document.body).getAllByRole('option').map(o => o.textContent?.trim())
      expect(nomes).toContain('Acompanhamento de pedidos')
      return nomes
    })

    expect(opcoes).toEqual(['Acompanhamento de pedidos', 'Atendimento ao cliente', 'Plugin X'])
    expect(opcoes).not.toContain('Order Tracking')
  })
})
