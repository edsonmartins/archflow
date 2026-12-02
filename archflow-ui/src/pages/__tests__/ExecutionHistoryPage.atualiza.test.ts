/**
 * QA8 (RCHFLW-253): a lista de Execuções só carregava ao abrir e ao trocar o filtro — a linha ficava "Em execução"
 * e o card "Rodando" em 1 até um F5. Agora ela tem "Atualizar" e se relê sozinha enquanto há execução viva.
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { MantineProvider } from '@mantine/core'

const workflowApiMock = vi.hoisted(() => ({ list: vi.fn() }))
const executionApiMock = vi.hoisted(() => ({ list: vi.fn() }))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' } }),
}))
vi.mock('../../services/api', () => ({
  workflowApi: workflowApiMock,
  executionApi: executionApiMock,
  ApiError: class extends Error {},
}))
vi.mock('../../components/VTable', async () => {
  const { createElement } = await import('react')
  return {
    VxTable: ({ records, loading }: { records: Array<{ id: string; status: string }>; loading: boolean }) =>
      createElement('div', { 'data-testid': 'tabela', 'data-loading': String(loading) }, records.map((r) =>
        createElement('span', { key: r.id, 'data-testid': `linha-${r.id}` }, r.status))),
    colunaApagada: (c: unknown) => c,
    colunaStatus: (c: unknown) => c,
  }
})
vi.mock('../../components/VTable/tokens', () => ({ selo: () => ({ tinta: '#000' }) }))

import ExecutionHistoryPage, { LIST_POLL_MS } from '../ExecutionHistoryPage'
import { useWorkflowStore } from '../../stores/workflow-store'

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
  useWorkflowStore.setState({ workflows: [], executions: [], loading: false, error: null })
  workflowApiMock.list.mockResolvedValue([])
})

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = null
  container?.remove()
  vi.useRealTimers()
})

async function render() {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(h(MantineProvider, null, h(MemoryRouter, null, h(ExecutionHistoryPage))))
  })
}

const status = (id: string) => container.querySelector(`[data-testid="linha-${id}"]`)?.textContent

describe('ExecutionHistoryPage — atualização (QA8, RCHFLW-253)', () => {
  it('com execução viva, a lista se relê sozinha, sem o carregando', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    executionApiMock.list.mockResolvedValue([{ id: 'e1', status: 'RUNNING' }])
    await render()
    expect(status('e1')).toBe('RUNNING')

    executionApiMock.list.mockResolvedValue([{ id: 'e1', status: 'COMPLETED' }])
    await act(async () => { await vi.advanceTimersByTimeAsync(LIST_POLL_MS) })

    expect(status('e1')).toBe('COMPLETED')
    const chamadas = executionApiMock.list.mock.calls.length
    // Tudo terminado: para de sondar.
    await act(async () => { await vi.advanceTimersByTimeAsync(LIST_POLL_MS * 3) })
    expect(executionApiMock.list.mock.calls.length).toBe(chamadas)
  })

  it('sem execução viva não sonda; o Atualizar relê', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    executionApiMock.list.mockResolvedValue([{ id: 'e1', status: 'COMPLETED' }])
    await render()
    await act(async () => { await vi.advanceTimersByTimeAsync(LIST_POLL_MS * 2) })
    expect(executionApiMock.list).toHaveBeenCalledTimes(1)

    await act(async () => {
      (container.querySelector('[data-testid="executions-refresh"]') as HTMLElement).click()
    })
    expect(executionApiMock.list).toHaveBeenCalledTimes(2)
  })
})
