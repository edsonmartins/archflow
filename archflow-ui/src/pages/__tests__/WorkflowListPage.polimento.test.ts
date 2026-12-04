/**
 * QA8 (RCHFLW-252) — polimento da lista de fluxos: "Pedem atenção" pelas execuções, busca sem acento, Ativar/Desativar
 * que falha avisa, e o Excluir aceita um clique só (o 2º DELETE deixava um erro para o diálogo do próximo fluxo).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { entrarComo } from '../../lib/__tests__/papeisDeTeste'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { MantineProvider } from '@mantine/core'
import { fireEvent, waitFor, within } from '@testing-library/dom'

const workflowApiMock = vi.hoisted(() => ({
  list: vi.fn(), execute: vi.fn(), setStatus: vi.fn(), get: vi.fn(), create: vi.fn(),
  update: vi.fn(), delete: vi.fn(), deployment: vi.fn(), versions: vi.fn(),
}))
const executionListMock = vi.hoisted(() => vi.fn())
const notificationsMock = vi.hoisted(() => ({ show: vi.fn(), hide: vi.fn() }))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string, o?: Record<string, string>) => (o ? `${k}[${Object.values(o).join('|')}]` : k),
    i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' },
  }),
}))
vi.mock('@mantine/notifications', () => ({ notifications: notificationsMock }))
vi.mock('../../services/api', async (importOriginal) => ({
  ApiError: (await importOriginal<typeof import('../../services/api')>()).ApiError,
  workflowApi: workflowApiMock,
  executionApi: { list: executionListMock },
}))

import WorkflowListPage from '../WorkflowListPage'
import { useWorkflowStore } from '../../stores/workflow-store'
import { ApiError } from '../../services/api'

let root: Root | null = null
let container: HTMLDivElement

const fluxo = (id: string, name: string) => ({
  id, name, description: '', status: 'draft', version: '1.0.0', stepCount: 1, updatedAt: '2026-11-25T00:00:00Z',
})

beforeEach(() => {
  entrarComo('ADMIN')
  vi.clearAllMocks()
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  ;(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    dispatchEvent: () => false,
  })) as any
  useWorkflowStore.setState({ workflows: [], loading: false, error: null })
  workflowApiMock.list.mockResolvedValue([fluxo('wf-1', 'Devolução'), fluxo('wf-2', 'Reembolso')])
  executionListMock.mockResolvedValue([
    { id: 'e1', workflowId: 'wf-1', status: 'FAILED', startedAt: '2026-11-30T10:00:00Z' },
    { id: 'e2', workflowId: 'wf-2', status: 'COMPLETED', startedAt: '2026-11-30T10:00:00Z' },
  ])
})

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = null
  container?.remove()
})

async function abrir() {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(h(MantineProvider, null,
      h(MemoryRouter, { initialEntries: ['/workflows'] },
        h(Routes, null, h(Route, { path: '/workflows', element: h(WorkflowListPage) })))))
  })
  const ui = within(container)
  await waitFor(() => ui.getByTestId('workflow-card-wf-1'))
  return ui
}

describe('WorkflowListPage — polimento QA8', () => {
  it('"Pedem atenção" conta o fluxo cuja última execução falhou', async () => {
    const ui = await abrir()
    // O valor do StatCard é o texto logo depois do cabeçalho (rótulo + ícone).
    const valor = () => ui.getByText('workflows.stats.attention').closest('.af-stat')!.children[1].textContent
    await waitFor(() => expect(valor()).toBe('1'))
    expect(executionListMock).toHaveBeenCalled()
  })

  it('a busca ignora acento', async () => {
    const ui = await abrir()
    await act(async () => {
      fireEvent.change(ui.getByPlaceholderText('workflows.search'), { target: { value: 'devolucao' } })
    })
    expect(ui.queryByTestId('workflow-card-wf-1')).not.toBeNull()
    expect(ui.queryByTestId('workflow-card-wf-2')).toBeNull()
  })

  it('Ativar que falha com 404 avisa e relê a lista', async () => {
    workflowApiMock.setStatus.mockRejectedValue(new ApiError(404, 'Workflow not found', ''))
    const ui = await abrir()
    const antes = workflowApiMock.list.mock.calls.length
    const ativar = within(ui.getByTestId('workflow-card-wf-1')).getByRole('button', { name: 'workflows.actions.activate' })
    await act(async () => { fireEvent.click(ativar) })
    await waitFor(() => expect(notificationsMock.show).toHaveBeenCalledWith(expect.objectContaining({
      color: 'red', title: 'workflows.toggleError', message: 'workflows.toggleErrorNotFound',
    })))
    await waitFor(() => expect(workflowApiMock.list.mock.calls.length).toBeGreaterThan(antes))
  })

  // RCHFLW-307 (revisão, achado 3): o Ativar relia sem `force` e pegava a leitura que já estava no ar — pedida antes
  // do PATCH (a de outra tela, ou a de fundo do chat) — e o card voltava a dizer "rascunho" com o fluxo já ativo.
  it('Ativar com uma leitura da lista no ar, pedida antes do PATCH: o card fica com o status de depois', async () => {
    const ui = await abrir()
    let chegarAntiga: (v: unknown[]) => void = () => {}
    workflowApiMock.list
      .mockReturnValueOnce(new Promise((r) => { chegarAntiga = r }))
      .mockResolvedValueOnce([{ ...fluxo('wf-1', 'Devolução'), status: 'active' }, fluxo('wf-2', 'Reembolso')])
    workflowApiMock.setStatus.mockResolvedValue(undefined)
    // Uma leitura comum no ar (outra tela relendo), de antes do PATCH.
    void useWorkflowStore.getState().fetchWorkflows()

    const ativar = within(ui.getByTestId('workflow-card-wf-1')).getByRole('button', { name: 'workflows.actions.activate' })
    await act(async () => { fireEvent.click(ativar) })
    await waitFor(() => expect(workflowApiMock.setStatus).toHaveBeenCalledWith('wf-1', 'active'))
    // A leitura antiga volta por último, com o status de antes.
    await act(async () => { chegarAntiga([fluxo('wf-1', 'Devolução'), fluxo('wf-2', 'Reembolso')]) })

    await waitFor(() => expect(useWorkflowStore.getState().workflows.find(w => w.id === 'wf-1')?.status).toBe('active'))
    await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
    expect(useWorkflowStore.getState().workflows.find(w => w.id === 'wf-1')?.status).toBe('active')
  })

  it('duplo clique em Excluir manda um DELETE só, e o diálogo do próximo fluxo abre sem erro velho', async () => {
    let liberar: () => void = () => {}
    workflowApiMock.delete.mockImplementation(() => new Promise<void>((r) => { liberar = r }))
    const ui = await abrir()
    const body = within(document.body)
    await act(async () => {
      fireEvent.click(within(ui.getByTestId('workflow-card-wf-1')).getByRole('button', { name: 'workflows.actions.delete' }))
    })
    const confirmar = await waitFor(() => body.getByTestId('delete-workflow-confirm'))
    await act(async () => { fireEvent.click(confirmar); fireEvent.click(confirmar) })
    expect(workflowApiMock.delete).toHaveBeenCalledTimes(1)
    await act(async () => { liberar() })
    await waitFor(() => expect(body.queryByTestId('delete-workflow-confirm')).toBeNull())

    await act(async () => {
      fireEvent.click(within(ui.getByTestId('workflow-card-wf-2')).getByRole('button', { name: 'workflows.actions.delete' }))
    })
    await waitFor(() => body.getByTestId('delete-workflow-confirm'))
    expect(body.queryByTestId('delete-workflow-error')).toBeNull()
  })

  it('lista indisponível: o cartão Fluxos mostra "—" sem afirmar "0 etapa no total" (RCHFLW-283)', async () => {
    useWorkflowStore.setState({ workflowsStatus: 'idle' })
    workflowApiMock.list.mockRejectedValue(new Error('O servidor não respondeu'))
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
      root!.render(h(MantineProvider, null,
        h(MemoryRouter, { initialEntries: ['/workflows'] },
          h(Routes, null, h(Route, { path: '/workflows', element: h(WorkflowListPage) })))))
    })
    const ui = within(container)
    await waitFor(() => ui.getByText('workflows.unavailable'))

    const cartao = ui.getByText('workflows.stats.total').closest('.af-stat')!
    expect(cartao.children[1].textContent).toBe('—')
    expect(cartao.textContent).not.toContain('workflows.hints.total')
  })
})
