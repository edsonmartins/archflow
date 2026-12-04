/**
 * RCHFLW-298 (reteste do QA8 OB-07): no detalhe de um trace com erro, o selo do cabeçalho já dizia "Erro", mas a linha
 * do span em "Linha do tempo dos spans" mostrava o status e o tipo crus — "ERROR" ao lado de "INTERNAL".
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { waitFor } from '@testing-library/dom'

const apiMock = vi.hoisted(() => ({ getTrace: vi.fn() }))

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (k: string) => `[${k}]`, i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' } }),
}))
vi.mock('../../../../services/observability-api', () => ({ observabilityApi: apiMock }))
vi.mock('../../../../components/VTable', async (importOriginal) => {
    const real = await importOriginal<Record<string, unknown>>()
    return { ...real, VxTable: () => h('table') }
})

import TraceDetailPage from '../TraceDetailPage'
import ptBR from '../../../../i18n/locales/pt-BR.json'
import en from '../../../../i18n/locales/en.json'

const INICIO = '2026-12-04T10:00:00Z'
const TRACE_COM_ERRO = {
    traceId: 'trace-52ac3674-063', tenantId: 'qa8-cliente', personaId: null, flowId: 'wf-1', executionId: 'exec-1',
    startedAt: INICIO, durationMs: 40, status: 'ERROR', error: 'O provedor do modelo recusou a chamada',
    attributes: {},
    spans: [{
        spanId: 'span-1', parentSpanId: null, name: 'flow.execute', kind: 'INTERNAL', startedAt: INICIO,
        durationMs: 40, status: 'ERROR', attributes: {}, events: [],
    }],
}

let root: Root | null = null
let container: HTMLDivElement
const byTestId = (id: string) => document.body.querySelector(`[data-testid="${id}"]`) as HTMLElement | null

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

async function abrir(traceId: string) {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
        root!.render(h(MantineProvider, null,
            h(MemoryRouter, { initialEntries: [`/admin/observability/traces/${traceId}`] },
                h(Routes, null, h(Route, { path: '/admin/observability/traces/:id', element: h(TraceDetailPage) })))))
    })
}

describe('TraceDetailPage — a linha do span no idioma da tela', () => {
    it('span com erro: tipo e status traduzidos, não INTERNAL/ERROR', async () => {
        apiMock.getTrace.mockResolvedValue(TRACE_COM_ERRO)
        await abrir(TRACE_COM_ERRO.traceId)

        await waitFor(() => expect(byTestId('span-status-span-1')).not.toBeNull())
        expect(byTestId('span-status-span-1')!.textContent).toBe('[admin.observability.traces.statusError]')
        expect(byTestId('span-kind-span-1')!.textContent).toBe('[admin.observability.traceDetail.spanKinds.INTERNAL]')
    })

    it.each([['pt-BR', ptBR], ['en', en]] as const)('%s: o rótulo do tipo INTERNAL existe', (_, locale) => {
        const detalhe = (locale as any).admin.observability.traceDetail
        expect(detalhe.spanKinds.INTERNAL).toBeTruthy()
        expect(detalhe.spanKinds.INTERNAL).not.toBe('INTERNAL')
    })
})
