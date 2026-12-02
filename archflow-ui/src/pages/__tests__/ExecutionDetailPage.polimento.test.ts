/**
 * QA8 (RCHFLW-253) — polimento do detalhe da execução: Parar uma execução em andamento daqui, 404 com frase do app
 * em vez de "Not Found" e o tipo do nó no lugar do StepType do motor (CUSTOM/TOOL).
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { entrarComo } from '../../lib/__tests__/papeisDeTeste'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { MantineProvider } from '@mantine/core'
import { fireEvent, waitFor, within } from '@testing-library/dom'

const workflowApiMock = vi.hoisted(() => ({ execute: vi.fn(), get: vi.fn() }))
const executionApiMock = vi.hoisted(() => ({ get: vi.fn(), cancel: vi.fn() }))
const confirmMock = vi.hoisted(() => vi.fn((o: { onConfirm: () => void }) => o.onConfirm()))
const ApiErrorMock = vi.hoisted(() => class extends Error {
  constructor(public status: number, message: string) { super(message) }
})

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string, o?: { defaultValue?: string }) => (k.startsWith('nodes.') ? `rótulo:${k}` : (o?.defaultValue ?? k)),
    i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' },
  }),
}))
vi.mock('../../services/api', () => ({
  workflowApi: workflowApiMock,
  executionApi: executionApiMock,
  ApiError: ApiErrorMock,
}))
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn(), hide: vi.fn() } }))
vi.mock('../../lib/confirm', () => ({ confirmAction: confirmMock }))

import ExecutionDetailPage from '../ExecutionDetailPage'

let root: Root | null = null
let container: HTMLDivElement

beforeEach(() => {
  entrarComo('ADMIN')
  vi.clearAllMocks()
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    dispatchEvent: () => false,
  })) as any
  workflowApiMock.get.mockResolvedValue({ steps: [{ id: 'n1', componentId: 'llm-chat', type: 'LLM-CHAT' }] })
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
  await act(async () => {
    root!.render(
      h(MantineProvider, null,
        h(MemoryRouter, { initialEntries: ['/executions/exec-1'] },
          h(Routes, null, h(Route, { path: '/executions/:id', element: h(ExecutionDetailPage) })))),
    )
  })
  return within(container)
}

const running = {
  id: 'exec-1', workflowId: 'wf-1', workflowName: 'Fluxo', status: 'RUNNING',
  steps: [{ stepId: 'n1', type: 'TOOL', status: 'RUNNING', stepIndex: 0 }],
}

describe('ExecutionDetailPage — Parar (QA8, RCHFLW-253)', () => {
  it('ADMIN para a execução em andamento daqui, e a tela relê o desfecho', async () => {
    executionApiMock.get.mockResolvedValueOnce(running)
      .mockResolvedValue({ ...running, status: 'CANCELLED', steps: [] })
    executionApiMock.cancel.mockResolvedValue({ ...running, status: 'CANCELLED' })
    const ui = await render()

    const stop = await waitFor(() => ui.getByTestId('execution-stop'))
    await act(async () => { fireEvent.click(stop) })

    expect(confirmMock).toHaveBeenCalledTimes(1)
    expect(executionApiMock.cancel).toHaveBeenCalledWith('exec-1')
    await waitFor(() => expect(ui.queryByTestId('execution-stop')).toBeNull())
  })

  it('sem execution:manage (DESIGNER) não vê o Parar', async () => {
    entrarComo('DESIGNER')
    executionApiMock.get.mockResolvedValue(running)
    const ui = await render()
    await waitFor(() => expect(container.textContent).toContain('Fluxo'))
    expect(ui.queryByTestId('execution-stop')).toBeNull()
  })

  it('execução terminada não tem Parar', async () => {
    executionApiMock.get.mockResolvedValue({ ...running, status: 'COMPLETED' })
    const ui = await render()
    await waitFor(() => expect(container.textContent).toContain('Fluxo'))
    expect(ui.queryByTestId('execution-stop')).toBeNull()
  })
})

describe('ExecutionDetailPage — 404 e tipo do nó (QA8, RCHFLW-253)', () => {
  it('execução inexistente mostra a frase do app, não "Not Found"', async () => {
    executionApiMock.get.mockRejectedValue(new ApiErrorMock(404, 'Not Found'))
    const ui = await render()
    await waitFor(() => ui.getByTestId('execution-detail-error'))
    expect(container.textContent).toContain('executionDetail.notFound')
    expect(container.textContent).not.toContain('Not Found')
  })

  it('o selo do passo é o tipo do nó do canvas, não o TOOL do motor', async () => {
    executionApiMock.get.mockResolvedValue({ ...running, status: 'COMPLETED',
      steps: [{ stepId: 'n1', type: 'TOOL', status: 'COMPLETED', stepIndex: 0 }] })
    const ui = await render()
    const badge = await waitFor(() => ui.getByTestId('execution-step-type'))
    expect(badge.textContent).toBe('rótulo:nodes.llm-chat.label')
    expect(container.textContent).not.toMatch(/\bTOOL\b/)
  })
})
