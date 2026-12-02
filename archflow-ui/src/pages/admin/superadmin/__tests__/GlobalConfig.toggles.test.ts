/**
 * Toggles do /admin/global (RCHFLW-179): nenhum caminho de execução os lê, mas a seção dizia "Recursos
 * ligados ou desligados para toda a plataforma". Até cada um ser ligado ao recurso que nomeia (decisão de
 * produto), a página diz que são preferências registradas e o que vale hoje em cada chave.
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { fireEvent, waitFor } from '@testing-library/dom'
import { notifications } from '@mantine/notifications'

const apiMock = vi.hoisted(() => ({
  getModels: vi.fn(), getPlanDefaults: vi.fn(), getToggles: vi.fn(), updateToggles: vi.fn(), toggleModel: vi.fn(),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' } }),
}))
vi.mock('../../../../services/admin-api', () => ({ globalConfigApi: apiMock }))
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn(), hide: vi.fn() } }))

import GlobalConfig from '../GlobalConfig'

async function montar() {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => { root!.render(h(MantineProvider, null, h(GlobalConfig))) })
  await waitFor(() => expect(document.body.querySelector('[data-testid="toggle-auditLog"]')).not.toBeNull())
}

const chave = (key: string) =>
  document.body.querySelector(`[data-testid="toggle-${key}"]`) as HTMLInputElement

let root: Root | null = null
let container: HTMLDivElement

beforeEach(() => {
  vi.clearAllMocks()
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    dispatchEvent: () => false,
  })) as any
  ;(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
  apiMock.getModels.mockResolvedValue([])
  apiMock.getPlanDefaults.mockResolvedValue([])
  apiMock.getToggles.mockResolvedValue({
    allowLocalModels: true, humanInTheLoop: true, brainSentry: true, debugMode: false,
    linktorNotifications: false, auditLog: true,
  })
})

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = null
  container?.remove()
})

describe('GlobalConfig — toggles', () => {
  it('diz que as chaves não estão ligadas ao runtime e o que vale hoje em cada uma', async () => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => { root!.render(h(MantineProvider, null, h(GlobalConfig))) })

    await waitFor(() => expect(document.body.querySelector('[data-testid="toggle-auditLog"]')).not.toBeNull())
    expect(document.body.querySelector('[data-testid="toggles-not-applied"]')).not.toBeNull()
    for (const key of ['allowLocalModels', 'humanInTheLoop', 'brainSentry', 'debugMode', 'linktorNotifications',
      'auditLog']) {
      expect(document.body.textContent).toContain(`admin.superadmin.globalConfig.toggleEffects.${key}`)
    }
  })

  it('QA8: um toggle salvo confirma e tira o alerta de uma falha anterior', async () => {
    await montar()
    apiMock.updateToggles.mockRejectedValueOnce(new Error('fora do ar'))
    await act(async () => { fireEvent.click(chave('debugMode')) })
    await waitFor(() => expect(document.body.querySelector('[data-testid="global-config-error"]')).not.toBeNull())
    expect(chave('debugMode').checked).toBe(false)

    apiMock.updateToggles.mockResolvedValueOnce(undefined)
    await act(async () => { fireEvent.click(chave('auditLog')) })

    await waitFor(() => expect(document.body.querySelector('[data-testid="global-config-error"]')).toBeNull())
    expect(notifications.show).toHaveBeenCalledWith(expect.objectContaining({
      title: 'admin.superadmin.globalConfig.toggleUpdated',
    }))
  })

  it('QA8: enquanto um toggle salva, os outros esperam — dois PUTs não correm em paralelo', async () => {
    await montar()
    let liberar: () => void = () => {}
    apiMock.updateToggles.mockImplementationOnce(() => new Promise<void>((ok) => { liberar = ok }))
    await act(async () => { fireEvent.click(chave('debugMode')) })

    expect(chave('auditLog').disabled).toBe(true)
    await act(async () => { fireEvent.click(chave('auditLog')) })
    expect(apiMock.updateToggles).toHaveBeenCalledTimes(1)

    apiMock.updateToggles.mockResolvedValue(undefined)
    await act(async () => { liberar() })
    await waitFor(() => expect(chave('auditLog').disabled).toBe(false))
    await act(async () => { fireEvent.click(chave('auditLog')) })
    expect(apiMock.updateToggles).toHaveBeenCalledTimes(2)
    // O segundo PUT leva o primeiro já aplicado.
    expect(apiMock.updateToggles).toHaveBeenLastCalledWith(expect.objectContaining({ debugMode: true, auditLog: false }))
  })
})
