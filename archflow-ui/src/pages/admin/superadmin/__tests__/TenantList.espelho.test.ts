/**
 * RCHFLW-306: em Administração › Tenants, os botões "Entrar" e "Detalhes" do espelho acessível da tabela (o que o
 * teclado e o leitor de tela alcançam) fazem o mesmo que os ícones desenhados — e uma vez só: o "Entrar" personifica e
 * vai para o workspace, sem que o clique da linha leve em seguida ao detalhe do tenant.
 *
 * <p>A tabela é a real: no jsdom ela desenha só o espelho acessível, em que cada ação visível é um botão.</p>
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { fireEvent, waitFor, within } from '@testing-library/dom'

const tenantApiMock = vi.hoisted(() => ({ list: vi.fn(), stats: vi.fn() }))
const navigate = vi.hoisted(() => vi.fn())

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' } }),
}))
vi.mock('react-router-dom', async (importOriginal) => {
  const real = await importOriginal<typeof import('react-router-dom')>()
  return { ...real, useNavigate: () => navigate }
})
vi.mock('../../../../services/admin-api', () => ({ tenantApi: tenantApiMock }))

import TenantList from '../TenantList'
import { useTenantStore } from '../../../../stores/useTenantStore'

const TENANT = {
  id: 'tenant_acme', name: 'ACME', plan: 'enterprise', status: 'active', createdAt: '2026-11-20',
  usage: { tokensThisMonth: 1000 }, limits: { tokensPerMonth: 10000 },
}
const STATS = {
  totalActive: 1, totalTrial: 0, executionsToday: 0, tokensThisMonth: 1000, impersonationEnabled: true,
}

let root: Root | null = null
let container: HTMLDivElement

beforeEach(() => {
  vi.clearAllMocks()
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  ;(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    dispatchEvent: () => false,
  })) as any
  tenantApiMock.list.mockResolvedValue([TENANT])
  tenantApiMock.stats.mockResolvedValue(STATS)
  useTenantStore.setState({ impersonating: null })
})

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = null
  container?.remove()
  useTenantStore.getState().exitImpersonation()
})

/** A linha do tenant no espelho acessível, já com as ações (o "Entrar" só aparece depois dos totais). */
async function linhaDoTenant() {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => { root!.render(h(MantineProvider, { env: 'test' }, h(TenantList))) })
  const ui = within(container)
  await waitFor(() => within(ui.getByTestId('tenant-row-tenant_acme'))
    .getByRole('button', { name: 'admin.superadmin.tenants.enter' }))
  return within(ui.getByTestId('tenant-row-tenant_acme'))
}

describe('Tenants — ações da linha no espelho acessível (RCHFLW-306)', () => {
  it('"Entrar" personifica o tenant e vai ao workspace — uma navegação só, sem cair no detalhe', async () => {
    const linha = await linhaDoTenant()

    await act(async () => {
      fireEvent.click(linha.getByRole('button', { name: 'admin.superadmin.tenants.enter' }))
    })

    expect(useTenantStore.getState().impersonating).toMatchObject({ id: 'tenant_acme', name: 'ACME' })
    expect(navigate).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith('/admin/workspace')
  })

  it('"Detalhes" abre o tenant sem personificar', async () => {
    const linha = await linhaDoTenant()

    await act(async () => {
      fireEvent.click(linha.getByRole('button', { name: 'admin.superadmin.tenants.details' }))
    })

    expect(useTenantStore.getState().impersonating).toBeNull()
    expect(navigate).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith('/admin/tenants/tenant_acme')
  })
})
