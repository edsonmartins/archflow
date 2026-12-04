/**
 * Revisão do retrabalho do RCHFLW-307: a tela Execuções decidia o alerta pelo `error` do store inteiro. Com a lista de
 * fluxos "failed", a releitura do runWorkflow do Copilot é uma leitura comum, que zera esse `error` — e a tabela trocava
 * o alerta "falha ao carregar execuções" (com o "tentar de novo") por "Nenhuma execução ainda", com as execuções
 * existindo. A tela julga pelo estado da lista de execuções, como o Início (RCHFLW-266).
 *
 * <p>A VxTable é a real (o alerta, o esqueleto e o vazio são HTML; o canvas só sai com linhas).</p>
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

import ExecutionHistoryPage from '../ExecutionHistoryPage'
import { useWorkflowStore, onSessionEnded } from '../../stores/workflow-store'

let root: Root | null = null
let container: HTMLDivElement

function adiado<T>() {
  let resolver!: (v: T) => void
  let rejeitar!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolver = res; rejeitar = rej })
  return { promise, resolver, rejeitar }
}

beforeEach(() => {
  vi.clearAllMocks()
  workflowApiMock.list.mockReset()
  executionApiMock.list.mockReset()
  const global = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean; ResizeObserver?: unknown }
  global.IS_REACT_ACT_ENVIRONMENT = true
  global.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
  // F5 ou primeira tela depois do login: a lista de fluxos nunca carregou nesta aba.
  onSessionEnded()
})

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = null
  container?.remove()
})

/** Abre a Execuções com o servidor fora: as duas leituras da montagem falham. */
async function abreComServidorFora() {
  workflowApiMock.list.mockRejectedValueOnce(new Error('Falha ao ler os fluxos'))
  executionApiMock.list.mockRejectedValueOnce(new Error('Falha ao ler as execuções'))
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(h(MantineProvider, null, h(MemoryRouter, { initialEntries: ['/executions'] }, h(ExecutionHistoryPage))))
  })
  expect(useWorkflowStore.getState()).toMatchObject({ workflowsStatus: 'failed', executionsStatus: 'failed' })
}

/** O que o handler do runWorkflow pede quando o nome não está na lista (CopilotAppOperator). */
const releituraDoRunWorkflow = () => useWorkflowStore.getState().fetchWorkflows({ force: true, background: true })

const alerta = () => container.querySelector('[role="alert"]')
const texto = () => container.textContent ?? ''

describe('Execuções: o alerta é o da lista de execuções (revisão do RCHFLW-307)', () => {
  it('a releitura da lista de fluxos que dá certo não troca o alerta por "Nenhuma execução"', async () => {
    await abreComServidorFora()
    expect(alerta()?.textContent).toContain('Falha ao ler as execuções')

    const releitura = adiado<unknown[]>()
    workflowApiMock.list.mockReturnValueOnce(releitura.promise)
    let lida!: Promise<boolean>
    await act(async () => { lida = releituraDoRunWorkflow() })
    // Durante a releitura (o store liga o carregando e zera o erro): o alerta continua, não o esqueleto.
    expect(alerta()?.textContent).toContain('Falha ao ler as execuções')
    expect(container.querySelector('[aria-busy="true"]')).toBeNull()

    await act(async () => {
      releitura.resolver([{ id: 'wf-1', name: 'Atendimento', description: '', version: '1', status: 'draft',
        updatedAt: '', stepCount: 1 }])
      await lida
    })
    expect(useWorkflowStore.getState().error).toBeNull()
    expect(alerta()?.textContent).toContain('Falha ao ler as execuções')
    expect(texto()).not.toContain('executions.empty')
    expect(texto()).not.toContain('executions.emptyCta')
  })

  it('a releitura que falha não põe a falha dos fluxos no alerta das execuções', async () => {
    await abreComServidorFora()

    workflowApiMock.list.mockRejectedValueOnce(new Error('Falha ao reler os fluxos'))
    await act(async () => { await releituraDoRunWorkflow() })

    expect(useWorkflowStore.getState().error).toBe('Falha ao reler os fluxos')
    expect(alerta()?.textContent).toContain('Falha ao ler as execuções')
    expect(alerta()?.textContent).not.toContain('fluxos')
  })

  it('o "tentar de novo" do alerta relê as execuções e traz a lista', async () => {
    await abreComServidorFora()
    workflowApiMock.list.mockResolvedValueOnce([])
    await act(async () => { await releituraDoRunWorkflow() })

    executionApiMock.list.mockResolvedValueOnce([])
    const tentar = alerta()?.querySelector('button') as HTMLButtonElement | null
    expect(tentar?.textContent).toBe('common.refresh')
    await act(async () => { tentar!.click() })

    expect(executionApiMock.list).toHaveBeenCalledTimes(2)
    expect(alerta()).toBeNull()
    expect(texto()).toContain('executions.empty')
  })
})
