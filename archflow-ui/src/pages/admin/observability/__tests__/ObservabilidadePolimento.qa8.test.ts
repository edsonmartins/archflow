/**
 * Polimento da observabilidade (QA8, RCHFLW-255).
 *
 * <ul>
 *   <li>Visão geral: sem nenhuma execução terminada no dia, a taxa de sucesso é "—", não "0.0%" em vermelho.</li>
 *   <li>Métricas: depois de uma falha, o alerta tem "Tentar de novo" e a aba se recupera.</li>
 * </ul>
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { fireEvent, waitFor, within } from '@testing-library/dom'

const apiMock = vi.hoisted(() => ({
    getOverview: vi.fn(), getMetricsSnapshot: vi.fn(), getMetricSeries: vi.fn(),
}))

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' } }),
}))
vi.mock('../../../../services/observability-api', () => ({ observabilityApi: apiMock }))
vi.mock('@mantine/charts', () => ({ AreaChart: () => h('div', { 'data-testid': 'area-chart' }) }))
vi.mock('../../../../components/VTable', async (importOriginal) => {
    const real = await importOriginal<Record<string, unknown>>()
    return { ...real, VxTable: () => h('table') }
})

import ObservabilityOverview from '../ObservabilityOverview'
import MetricsPage from '../MetricsPage'

const VISAO = {
    totalExecutionsToday: 2, successRate: 0, avgLatencyMs: 0, p95LatencyMs: 0, errorRate: 0, activeStreams: 0,
    totalAuditEventsToday: 0, topPersonas: [], latencySparkline: [], pausedExecutionsToday: 1,
    finishedExecutionsToday: 0,
}

let root: Root | null = null
let container: HTMLDivElement

async function montar(elemento: ReturnType<typeof h>) {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => { root!.render(h(MantineProvider, null, elemento)) })
    return within(container)
}

beforeEach(() => {
    vi.clearAllMocks()
    ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
    window.matchMedia ??= ((q: string) => ({
        matches: false, media: q, onchange: null,
        addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
        dispatchEvent: () => false,
    })) as any
    ;(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
})

afterEach(async () => {
    await act(async () => { root?.unmount() })
    root = null
    container?.remove()
})

describe('Visão geral — taxa de sucesso sem execuções terminadas', () => {
    it('mostra — e diz que nenhuma terminou, em vez de 0.0%', async () => {
        apiMock.getOverview.mockResolvedValue(VISAO)
        const ui = await montar(h(ObservabilityOverview))

        await waitFor(() => ui.getByText('admin.observability.overview.noFinished'))
        expect(container.textContent).not.toContain('0.0%')
    })

    it('com execuções terminadas, a taxa aparece como antes', async () => {
        apiMock.getOverview.mockResolvedValue({ ...VISAO, successRate: 0.5, errorRate: 0.5, finishedExecutionsToday: 2 })
        const ui = await montar(h(ObservabilityOverview))

        // O #181 formata no separador do idioma (50,0% em pt-BR).
        await waitFor(() => ui.getByText(/^50[.,]0%$/))
        expect(ui.queryByText('admin.observability.overview.noFinished')).toBeNull()
    })
})

describe('Métricas — recusa ao ADMIN de um tenant cliente (RCHFLW-291)', () => {
    it('a recusa do servidor aparece no idioma da tela, não em inglês', async () => {
        apiMock.getMetricsSnapshot.mockRejectedValue(
            new Error('The metrics snapshot aggregates all tenants and requires the ADMIN role'))
        apiMock.getMetricSeries.mockResolvedValue([])
        const ui = await montar(h(MetricsPage))

        await waitFor(() => ui.getByTestId('metrics-error'))
        expect(ui.getByTestId('metrics-error').textContent).toContain('serverErrors.metricsPlatformOnly')
        expect(container.textContent).not.toContain('aggregates all tenants')
    })
})

describe('Métricas — recuperação depois de uma falha', () => {
    it('o alerta tem Tentar de novo, e a nova leitura tira o alerta', async () => {
        apiMock.getMetricsSnapshot.mockRejectedValueOnce(new Error('fora do ar'))
        apiMock.getMetricsSnapshot.mockResolvedValue({ timestamp: '2026-12-01T00:00:00Z', counters: {}, values: {}, stats: {} })
        apiMock.getMetricSeries.mockResolvedValue([{ metric: 'latency_ms', buckets: [], values: [] }])
        const ui = await montar(h(MetricsPage))
        await waitFor(() => ui.getByTestId('metrics-error'))

        await act(async () => { fireEvent.click(ui.getByTestId('metrics-retry')) })

        await waitFor(() => ui.getByTestId('metric-select'))
        expect(ui.queryByTestId('metrics-error')).toBeNull()
        expect(apiMock.getMetricsSnapshot).toHaveBeenCalledTimes(2)
    })
})
