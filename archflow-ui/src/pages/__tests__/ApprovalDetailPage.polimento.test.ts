/**
 * QA8 (RCHFLW-253) — polimento do detalhe da aprovação: a dica do modo edição para proposta em texto, a proposta
 * vazia recusada antes da confirmação e a trava contra o duplo clique no confirmar.
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { MantineProvider } from '@mantine/core'

const approvalApiMock = vi.hoisted(() => ({ get: vi.fn(), submit: vi.fn() }))
const notificationsMock = vi.hoisted(() => ({ show: vi.fn(), hide: vi.fn() }))
const confirmMock = vi.hoisted(() => vi.fn((o: { onConfirm: () => void }) => o.onConfirm()))


vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string, opts?: Record<string, unknown>) => (opts && !('defaultValue' in opts) ? `${k}:${JSON.stringify(opts)}` : k),
    i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' },
  }),
}))
vi.mock('../../services/approval-api', () => ({ approvalApi: approvalApiMock }))
vi.mock('@mantine/notifications', () => ({ notifications: notificationsMock }))
vi.mock('../../lib/confirm', () => ({ confirmAction: confirmMock }))

import ApprovalDetailPage from '../ApprovalDetailPage'
import { entrarComo } from '../../lib/__tests__/papeisDeTeste'

const TEXTO = 'Prezado cliente,\nseu reembolso de R$ 320,00 foi aprovado.\n' + 'Detalhes do pedido. '.repeat(200)

const pending = {
  requestId: 'req-1', tenantId: 'acme', flowId: 'exec-1', stepId: 'gate', status: 'PENDING',
  title: 'Reembolso', description: 'Confirme o texto', proposal: TEXTO,
  createdAt: '2026-11-24T12:00:00Z', expiresAt: null, flowName: 'QA Aprovação',
}

let root: Root | null = null
let container: HTMLDivElement

beforeEach(() => {
  // Decidir exige execution:manage (RCHFLW-136): quem decide nestes cenários é o ADMIN.
  entrarComo('ADMIN')
  vi.clearAllMocks()
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  ;(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    dispatchEvent: () => false,
  })) as any
  if (!(document as any).fonts) {
    Object.defineProperty(document, 'fonts', {
      value: { addEventListener() {}, removeEventListener() {} }, configurable: true,
    })
  }
  approvalApiMock.get.mockResolvedValue(pending)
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
        h(MemoryRouter, { initialEntries: ['/approvals/req-1?flowId=exec-1'] },
          h(Routes, null,
            h(Route, { path: '/approvals/:id', element: h(ApprovalDetailPage) }),
            h(Route, { path: '/approvals', element: h('div', null, 'fila') })))),
    )
  })
}

const byTestId = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null

async function click(id: string) {
  await act(async () => { byTestId(id)!.click() })
}

/** Digita no textarea controlado do React (o setter nativo dispara o onChange). */
async function type(el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  await act(async () => {
    setter.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('ApprovalDetailPage — polimento (QA8, RCHFLW-253)', () => {
  it('proposta em texto: a dica do modo edição fala de texto, não de JSON', async () => {
    await render()
    await click('approval-edit-toggle')
    expect(container.textContent).toContain('approvals.detail.proposalEditTextHint')
    expect(container.textContent).not.toContain('approvals.detail.proposalEditHint')
  })

  it('proposta em JSON: a dica continua falando do JSON', async () => {
    approvalApiMock.get.mockResolvedValue({ ...pending, proposal: { valor: 800 } })
    await render()
    await click('approval-edit-toggle')
    expect(container.textContent).toContain('approvals.detail.proposalEditHint')
  })

  it('"null" ou texto vazio não chegam à confirmação: o aviso fica no campo', async () => {
    approvalApiMock.get.mockResolvedValue({ ...pending, proposal: { valor: 800 } })
    await render()
    await click('approval-edit-toggle')
    await type(byTestId('approval-edit-payload') as HTMLTextAreaElement, 'null')
    await click('approval-approve')

    expect(confirmMock).not.toHaveBeenCalled()
    expect(approvalApiMock.submit).not.toHaveBeenCalled()
    expect(container.textContent).toContain('approvals.detail.emptyEdit')
  })

  it('texto em branco numa proposta em texto também é recusado antes', async () => {
    await render()
    await click('approval-edit-toggle')
    await type(byTestId('approval-edit-payload') as HTMLTextAreaElement, '   ')
    await click('approval-approve')

    expect(confirmMock).not.toHaveBeenCalled()
    expect(container.textContent).toContain('approvals.detail.emptyEdit')
  })

  it('o duplo clique no confirmar manda uma decisão só', async () => {
    let resolve!: (v: unknown) => void
    approvalApiMock.submit.mockReturnValue(new Promise((r) => { resolve = r }))
    // O diálogo chama onConfirm duas vezes, como o duplo clique no botão dele antes de fechar.
    confirmMock.mockImplementationOnce((o: { onConfirm: () => void }) => { o.onConfirm(); o.onConfirm() })
    await render()

    await click('approval-approve')
    expect(approvalApiMock.submit).toHaveBeenCalledTimes(1)
    await act(async () => { resolve({ ...pending, status: 'APPROVED', decidedBy: 'admin' }) })
  })
})
