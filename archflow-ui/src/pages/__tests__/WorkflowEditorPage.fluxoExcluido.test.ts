/**
 * RCHFLW-292 — Executar de um fluxo excluído em outra aba. O Salvar já dizia "Este fluxo não existe mais…"; o Executar
 * não:
 * - EXECUTOR (não salva antes): o /ag-ui/workflows/{id} responde 200 com o RUN_ERROR "workflow not found: wf-…", e o
 *   toast mostrava essa frase crua, em inglês;
 * - DESIGNER (salva antes): o PUT dá 404 e o toast dizia só "Falha ao salvar o fluxo".
 * Os dois passam a usar a frase do 404 do Salvar.
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { entrarComo } from '../../lib/__tests__/papeisDeTeste'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Route, Routes } from 'react-router-dom'
import { MemoryDataRouter } from '../../lib/__tests__/roteadorDeTeste'
import { MantineProvider } from '@mantine/core'
import { fireEvent, waitFor, within } from '@testing-library/dom'
import type { AgUiEvent } from '../../services/agui-client'

const workflowApiMock = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn() }))
const executionApiMock = vi.hoisted(() => ({ get: vi.fn() }))
const yamlApiMock = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn() }))
const stopMock = vi.hoisted(() => vi.fn(async () => 'stopped' as const))
const runMock = vi.hoisted(() => vi.fn((_id: string, _input: unknown, _onEvent: (ev: AgUiEvent) => void) => stopMock))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string) => k,
    i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' },
  }),
}))
vi.mock('../../services/api', () => ({
  workflowApi:  workflowApiMock,
  executionApi: executionApiMock,
}))
vi.mock('../../services/workflow-yaml-api', () => ({ workflowYamlApi: yamlApiMock }))
vi.mock('../../services/agui-client', () => ({ runAgUiWorkflow: runMock }))
vi.mock('../../components/copilot/CopilotGenerateBridge', () => ({
  requestCopilotGeneration: vi.fn(),
  newCopilotGenerateNotificationId: () => 'archflow-copilot-generate-test',
  hideGenerationOutcome: vi.fn(),
}))
vi.mock('../../components/PublishModal', () => ({ PublishModal: () => null }))
vi.mock('../../components/NodePalette', () => ({ NodePalette: () => null }))
vi.mock('../../components/PropertyPanel', () => ({ PropertyPanel: () => null }))
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn(), hide: vi.fn() } }))

import { WorkflowEditor } from '../WorkflowEditorPage'
import { useFlowStore } from '../../components/FlowCanvas/store/useFlowStore'
import { useWorkflowStore } from '../../stores/workflow-store'

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function step(id: string, label: string) {
  return { id, type: 'LLM-CHAT', componentId: 'llm-chat', label, position: { x: 0, y: 0 }, configuration: {}, connections: [] }
}

const doc = {
  id: 'wf-1',
  metadata: { name: 'Fluxo', description: '', version: '1.0.0', category: '', tags: [] },
  configuration: {},
  steps: [step('a', 'Primeiro')],
}

let root: Root | null = null
let container: HTMLDivElement

beforeEach(() => {
  vi.clearAllMocks()
  ;(globalThis as any).ResizeObserver = ResizeObserverStub
  ;(globalThis as any).DOMMatrixReadOnly ??= class { m22 = 1 }
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    dispatchEvent: () => false,
  })) as any
  useWorkflowStore.setState({ currentWorkflow: null, error: null, loading: false })
  useFlowStore.setState({
    nodes: [], edges: [], canvasApi: null, pendingCanvasOps: [],
    isExecuting: false, executionId: null, executionState: {},
  })
  workflowApiMock.get.mockResolvedValue(doc)
  workflowApiMock.update.mockImplementation(async (_id: string, body: unknown) => body)
  executionApiMock.get.mockResolvedValue({ id: 'exec-9', workflowId: 'wf-1', status: 'FAILED', steps: [] })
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
    root!.render(
      h(MantineProvider, null,
        h(MemoryDataRouter, { initialEntries: ['/editor/wf-1'] },
          h(Routes, null, h(Route, { path: '/editor/:id', element: h(WorkflowEditor) })))),
    )
  })
  // Só leitura (EXECUTOR) não registra a API do canvas: espera o fluxo da rota no cabeçalho.
  await waitFor(() => expect(within(container).getByTestId('editor-title').textContent).toBe('Fluxo'))
}

async function executar() {
  await act(async () => { fireEvent.click(within(container).getByTestId('editor-run')) })
  const confirm = await waitFor(() => within(document.body).getByTestId('run-input-confirm'))
  await act(async () => { fireEvent.click(confirm) })
}

describe('WorkflowEditor — Executar de fluxo excluído (RCHFLW-292)', () => {
  it('EXECUTOR: o RUN_ERROR "workflow not found" vira a frase do 404 do Salvar, não o texto cru em inglês', async () => {
    entrarComo('EXECUTOR')
    const { notifications } = await import('@mantine/notifications')
    await abrir()
    await executar()
    await waitFor(() => expect(runMock).toHaveBeenCalledTimes(1))
    const onEvent = runMock.mock.calls[0][2]

    act(() => { onEvent({ type: 'RUN_ERROR', message: 'workflow not found: wf-1' }) })

    expect(vi.mocked(notifications.show).mock.calls.map(c => c[0]).at(-1))
      .toMatchObject({ title: 'editor.notif.execFailed', message: 'editor.notif.saveErrorNotFound', color: 'red' })
  })

  it('outro RUN_ERROR continua mostrando a frase do servidor', async () => {
    entrarComo('EXECUTOR')
    const { notifications } = await import('@mantine/notifications')
    await abrir()
    await executar()
    await waitFor(() => expect(runMock).toHaveBeenCalledTimes(1))

    act(() => { runMock.mock.calls[0][2]({ type: 'RUN_ERROR', message: 'Seu papel não permite executar este fluxo.' }) })

    expect(vi.mocked(notifications.show).mock.calls.map(c => c[0]).at(-1))
      .toMatchObject({ message: 'Seu papel não permite executar este fluxo.' })
  })

  it('DESIGNER: o Salvar que precede o run dá 404 → a frase do 404 do Salvar, não "Falha ao salvar o fluxo"', async () => {
    entrarComo('DESIGNER')
    const { notifications } = await import('@mantine/notifications')
    workflowApiMock.update.mockRejectedValue(Object.assign(new Error('Workflow not found: wf-1'), { status: 404 }))
    await abrir()
    // Uma edição no canvas: o Executar salva antes de rodar.
    act(() => { useFlowStore.getState().updateNodeConfig('a', 'systemPrompt', 'mudou') })
    await executar()

    await waitFor(() => expect(vi.mocked(notifications.show).mock.calls.map(c => c[0]).at(-1))
      .toMatchObject({ title: 'editor.notif.execStartError', message: 'editor.notif.saveErrorNotFound' }))
    expect(runMock).not.toHaveBeenCalled()
  })
})
