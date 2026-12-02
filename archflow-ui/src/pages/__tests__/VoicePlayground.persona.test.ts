/**
 * RCHFLW-242: depois de parar a sessão, trocar a persona não valia — a próxima sessão reaproveitava o cliente
 * criado com a persona anterior e abria /realtime/{tenant}/{persona antiga}.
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

const criados = vi.hoisted(() => [] as { personaId: string }[])

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' } }),
}))
vi.mock('../../services/workflow-config-api', () => ({
  workflowConfigApi: { getPersonas: vi.fn(async () => []) },
}))
vi.mock('../../services/realtime-client', () => {
  class FakeClient {
    private statusListeners: ((s: string) => void)[] = []
    constructor(config: { personaId: string }) { criados.push({ personaId: config.personaId }) }
    onStatus(l: (s: string) => void) { this.statusListeners.push(l); return () => {} }
    onMessage() { return () => {} }
    async start() { this.statusListeners.forEach(l => l('recording')) }
    async stop() { this.statusListeners.forEach(l => l('closed')) }
  }
  return { RealtimeClient: FakeClient, realtimeTenantId: () => 't' }
})

import VoicePlaygroundPage from '../VoicePlaygroundPage'

let root: Root | null = null
let container: HTMLDivElement

beforeEach(() => {
  criados.length = 0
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

describe('Voz — trocar a persona depois de parar (RCHFLW-242)', () => {
  it('a sessão seguinte abre com a persona escolhida, não com a anterior', async () => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
      root!.render(h(MantineProvider, { env: 'test' }, h(MemoryRouter, null, h(VoicePlaygroundPage))))
    })
    const ui = within(container)
    const mic = () => ui.getByTestId('mic-button')

    await act(async () => { fireEvent.click(mic()) })
    await act(async () => { fireEvent.click(mic()) })
    expect(criados.map(c => c.personaId)).toEqual(['order_tracking'])

    await act(async () => { fireEvent.click(ui.getByTestId('voice-persona')) })
    const opcao = await waitFor(() => within(document.body).getByRole('option', { name: /fallbackPersonas.sales/ }))
    await act(async () => { fireEvent.click(opcao) })
    await act(async () => { fireEvent.click(mic()) })

    expect(criados.map(c => c.personaId)).toEqual(['order_tracking', 'sales'])
  })
})

describe('Voz — textos no idioma da interface (QA8)', () => {
  it('erros conhecidos do cliente e do navegador viram texto traduzido; o resto passa como veio', async () => {
    const { voiceErrorText } = await import('../VoicePlaygroundPage')
    const t = (k: string) => k
    expect(voiceErrorText('Microphone permission denied', t)).toBe('voicePlayground.errors.micDenied')
    expect(voiceErrorText(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }), t))
      .toBe('voicePlayground.errors.micDenied')
    expect(voiceErrorText(Object.assign(new Error('x'), { name: 'NotFoundError' }), t))
      .toBe('voicePlayground.errors.micNotFound')
    expect(voiceErrorText(new Error('WebSocket connect timeout'), t)).toBe('voicePlayground.errors.connectTimeout')
    expect(voiceErrorText(new Error('WebSocket error'), t)).toBe('voicePlayground.errors.connectFailed')
    expect(voiceErrorText(undefined, t)).toBe('voicePlayground.startFailed')
    expect(voiceErrorText('Persona desconhecida', t)).toBe('Persona desconhecida')
  })
})
