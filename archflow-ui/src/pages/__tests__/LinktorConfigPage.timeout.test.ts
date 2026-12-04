/**
 * RCHFLW-282 (reteste do QA8 OB-17): com o Timeout em 30, apagar o campo e Salvar gravava 30 no servidor, mas o campo
 * ficava em branco até o F5. Apagado virava 30 no estado na hora — o mesmo valor de antes —, e o NumberInput mantinha
 * o texto vazio que a pessoa deixou. Partindo de 60 o campo voltava a mostrar 30, porque aí o valor mudava.
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { entrarComo } from '../../lib/__tests__/papeisDeTeste'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { MantineProvider } from '@mantine/core'
import { fireEvent, waitFor, within } from '@testing-library/dom'

const notificationsMock = vi.hoisted(() => ({ show: vi.fn(), hide: vi.fn() }))

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' } }),
}))
vi.mock('@mantine/notifications', () => ({ notifications: notificationsMock }))

import LinktorConfigPage from '../LinktorConfigPage'

const CONFIG = {
    enabled: true, apiBaseUrl: 'http://localhost:18999/api/v1', apiKey: '', accessToken: '',
    mcpCommand: '', timeoutSeconds: 30,
}

/** O servidor de mentira: devolve no PUT o que recebeu, como o real (o vazio já chega como 30). */
let corposDoPut: Record<string, unknown>[] = []
function rede(timeoutInicial: number) {
    corposDoPut = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
        if (!/\/admin\/linktor$/.test(url)) return new Response('', { status: 404 })
        if ((init?.method ?? 'GET') === 'PUT') {
            const corpo = JSON.parse(String(init!.body))
            corposDoPut.push(corpo)
            return new Response(JSON.stringify(corpo), { status: 200 })
        }
        return new Response(JSON.stringify({ ...CONFIG, timeoutSeconds: timeoutInicial }), { status: 200 })
    }))
}

let root: Root | null = null
let container: HTMLDivElement

async function render() {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
        root!.render(h(MantineProvider, null, h(MemoryRouter, null, h(LinktorConfigPage))))
    })
    const ui = within(container)
    await waitFor(() => ui.getByTestId('linktor-timeout'))
    return ui
}

beforeEach(() => {
    entrarComo('ADMIN')
    ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
    window.matchMedia ??= ((q: string) => ({
        matches: false, media: q, onchange: null,
        addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
        dispatchEvent: () => false,
    })) as any
    ;(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
    sessionStorage.clear()
    notificationsMock.show.mockClear()
})

afterEach(async () => {
    await act(async () => { root?.unmount() })
    root = null
    container?.remove()
    vi.unstubAllGlobals()
})

describe('Linktor — Timeout apagado', () => {
    it.each([30, 60])('partindo de %i: grava 30 e o campo volta a mostrar 30 depois de salvar', async (inicial) => {
        rede(inicial)
        const ui = await render()
        const campo = ui.getByTestId('linktor-timeout') as HTMLInputElement
        expect(campo.value).toBe(String(inicial))

        await act(async () => { fireEvent.change(campo, { target: { value: '' } }) })
        // Vazio é o padrão (30), não um erro: o Salvar continua disponível.
        expect((ui.getByTestId('linktor-save') as HTMLButtonElement).disabled).toBe(false)
        await act(async () => { fireEvent.click(ui.getByTestId('linktor-save')) })

        await waitFor(() => expect(corposDoPut).toHaveLength(1))
        expect(corposDoPut[0].timeoutSeconds).toBe(30)
        await waitFor(() => expect((ui.getByTestId('linktor-timeout') as HTMLInputElement).value).toBe('30'))
    })
})
