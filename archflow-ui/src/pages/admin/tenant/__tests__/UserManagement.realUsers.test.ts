/**
 * Admin › Usuários sobre o login de verdade (RCHFLW-85): a lista é a do backend (sem "João Silva" /
 * "Maria Santos"), os papéis e as permissões vêm de `GET /admin/workspace/roles`, o convite mostra o link
 * de aceite uma vez (o produto não envia e-mail) e uma recusa do backend aparece como frase no diálogo.
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'

const userApiMock = vi.hoisted(() => ({
  list: vi.fn(), roles: vi.fn(), invite: vi.fn(), update: vi.fn(), remove: vi.fn(), revoke: vi.fn(),
  reissue: vi.fn(),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string, o?: Record<string, unknown>) => (o && 'email' in o ? `${k}:${String(o.email)}` : k),
    i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' },
  }),
}))
vi.mock('../../../../services/admin-api', () => ({
  userApi: userApiMock,
  invitationLink: (token: string) => `http://localhost/accept-invite?token=${encodeURIComponent(token)}`,
}))
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn(), hide: vi.fn() } }))
vi.mock('../../../../lib/confirm', () => ({ confirmAction: vi.fn() }))

import UserManagement from '../UserManagement'
import { confirmAction } from '../../../../lib/confirm'

const ROLES = [
  { name: 'ADMIN', description: 'Full system access', permissions: ['*:*'] },
  { name: 'DESIGNER', description: 'Edit', permissions: ['agent:read', 'workflow:create', 'workflow:read'] },
  { name: 'EXECUTOR', description: 'Run', permissions: ['workflow:execute', 'workflow:read'] },
  { name: 'VIEWER', description: 'Read', permissions: ['agent:read', 'execution:read', 'workflow:read'] },
]
const ADMIN = {
  id: 'user-1', name: 'System Administrator', email: 'admin@archflow.local', role: 'ADMIN', status: 'active',
  lastAccessAt: '2026-11-25T12:00:00Z', invitationExpiresAt: null,
}

let root: Root | null = null
let container: HTMLDivElement

beforeEach(() => {
  vi.clearAllMocks()
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    dispatchEvent: () => false,
  })) as any
  ;(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
  Element.prototype.scrollIntoView ??= function () {}
  userApiMock.list.mockResolvedValue([ADMIN])
  userApiMock.roles.mockResolvedValue(ROLES)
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
    root!.render(h(MantineProvider, null, h(UserManagement)))
  })
}

const byTestId = (id: string) => document.body.querySelector(`[data-testid="${id}"]`) as HTMLElement | null

async function click(el: Element | null) {
  expect(el).not.toBeNull()
  await act(async () => {
    el!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    el!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

async function waitFor(id: string) {
  for (let i = 0; i < 50 && byTestId(id) === null; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
  }
  expect(byTestId(id)).not.toBeNull()
}

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function fillInvite(email: string, roleLabel: string) {
  await click(byTestId('user-invite'))
  await waitFor('invite-form')
  await type(byTestId('invite-email') as HTMLInputElement, email)
  await click(byTestId('invite-role'))
  const option = Array.from(document.body.querySelectorAll('[role="option"]'))
    .find((o) => o.textContent === roleLabel)
  await click(option ?? null)
}

describe('UserManagement — usuários reais do workspace', () => {
  it('lista o que o backend devolve — nenhum usuário de demonstração', async () => {
    await render()

    const rows = byTestId('user-list')!.querySelectorAll('tbody tr')
    expect(rows).toHaveLength(1)
    expect(byTestId('user-row-user-1')!.textContent).toContain('System Administrator')
    expect(byTestId('user-row-user-1')!.textContent).toContain('admin.tenant.users.roles.ADMIN')
    expect(document.body.textContent).not.toContain('João Silva')
    expect(document.body.textContent).not.toContain('Maria Santos')
  })

  it('os cartões de papel são os do backend, com as permissões que cada um concede', async () => {
    await render()

    for (const role of ROLES) {
      expect(byTestId(`role-card-${role.name}`)).not.toBeNull()
    }
    const viewer = byTestId('role-card-VIEWER')!.textContent
    expect(viewer).toContain('admin.tenant.users.permissionNames.execution_read')
    expect(viewer).not.toContain('admin.tenant.users.permissionNames.workflow_create')
    expect(byTestId('role-card-ADMIN')!.textContent).toContain('admin.tenant.users.permissionNames.all')
    // A matriz antiga (admin/editor/viewer) não existe no backend.
    expect(byTestId('role-card-editor')).toBeNull()
  })

  it('convidar envia o papel do backend e mostra o link de aceite uma vez', async () => {
    userApiMock.invite.mockResolvedValue({
      user: { id: 'user-2', name: 'viewer.teste@example.com', email: 'viewer.teste@example.com', role: 'VIEWER',
        status: 'invited', lastAccessAt: null, invitationExpiresAt: '2099-11-28T12:00:00Z' },
      invitationToken: 'user-2.SEGREDO',
      expiresAt: '2099-11-28T12:00:00Z',
    })
    await render()
    await fillInvite('viewer.teste@example.com', 'admin.tenant.users.roles.VIEWER')
    await click(byTestId('invite-send'))

    expect(userApiMock.invite).toHaveBeenCalledWith({ email: 'viewer.teste@example.com', role: 'VIEWER' })
    await waitFor('invite-link')
    expect(byTestId('invite-link-url')!.textContent)
      .toBe('http://localhost/accept-invite?token=user-2.SEGREDO')
    expect(byTestId('user-row-user-2')!.textContent).toContain('admin.tenant.users.status.invited')
  })

  it('recusa do backend aparece como frase no diálogo, que continua aberto', async () => {
    userApiMock.invite.mockRejectedValue(new Error('A user with the e-mail ana@acme.com already exists'))
    await render()
    await fillInvite('ana@acme.com', 'admin.tenant.users.roles.DESIGNER')
    await click(byTestId('invite-send'))

    await waitFor('invite-error')
    expect(byTestId('invite-error')!.textContent).toContain('already exists')
    expect(byTestId('invite-error')!.textContent).not.toContain('{')
    expect(byTestId('invite-form')).not.toBeNull()
  })

  it('recusa com código: o diálogo mostra a frase traduzida, não a frase em inglês do backend', async () => {
    userApiMock.invite.mockRejectedValue(Object.assign(
      new Error('A user with the e-mail ana@acme.com already exists'), { code: 'USER_EXISTS' }))
    await render()
    await fillInvite('ana@acme.com', 'admin.tenant.users.roles.DESIGNER')
    await click(byTestId('invite-send'))

    await waitFor('invite-error')
    expect(byTestId('invite-error')!.textContent).toContain('workspaceUserErrors.USER_EXISTS')
    expect(byTestId('invite-error')!.textContent).not.toContain('already exists')
  })

  it('sem resposta do backend, o erro aparece — nada de lista inventada', async () => {
    userApiMock.list.mockRejectedValue(new Error('Administration endpoints require the ADMIN role'))
    await render()

    // A recusa conhecida do servidor vem traduzida, não em inglês (RCHFLW-266).
    expect(byTestId('users-error')!.textContent).toContain('serverErrors.adminOnly')
    expect(byTestId('user-list')!.querySelectorAll('tbody tr')).toHaveLength(0)
  })
})

describe('UserManagement — duplo clique no convite (RCHFLW-236)', () => {
  it('dois cliques em Enviar convite geram um convite só, e o lugar do botão passa a ser Copiar link', async () => {
    let resolver: (v: unknown) => void = () => {}
    userApiMock.invite.mockReturnValue(new Promise((r) => { resolver = r }))
    await render()
    await fillInvite('viewer.teste@example.com', 'admin.tenant.users.roles.VIEWER')

    await click(byTestId('invite-send'))
    await click(byTestId('invite-send'))
    expect(userApiMock.invite).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolver({
        user: { id: 'user-2', name: 'v', email: 'viewer.teste@example.com', role: 'VIEWER', status: 'invited',
          lastAccessAt: null, invitationExpiresAt: '2026-11-28T12:00:00Z' },
        invitationToken: 'user-2.SEGREDO', expiresAt: '2026-11-28T12:00:00Z',
      })
    })
    await waitFor('invite-link')
    // O último botão do grupo (à direita, onde estava o Enviar convite) é o Copiar link, não o Concluir.
    const botoes = byTestId('invite-link')!.querySelectorAll('button')
    expect(botoes[botoes.length - 1].getAttribute('data-testid')).toBe('invite-copy')
  })
})

describe('UserManagement — gerar novo link de um convite pendente (QA8 RCHFLW-251)', () => {
  const CONVIDADO = {
    id: 'user-3', name: 'ana@acme.com', email: 'ana@acme.com', role: 'VIEWER', status: 'invited',
    lastAccessAt: null, invitationExpiresAt: '2099-11-20T12:00:00Z',
  }

  it('a linha do convite oferece Gerar novo link; confirmado, o diálogo mostra o link novo com Copiar', async () => {
    userApiMock.list.mockResolvedValue([ADMIN, CONVIDADO])
    userApiMock.reissue.mockResolvedValue({
      user: { ...CONVIDADO, invitationExpiresAt: '2099-11-30T12:00:00Z' },
      invitationToken: 'user-3.NOVO', expiresAt: '2099-11-30T12:00:00Z',
    })
    vi.mocked(confirmAction).mockImplementation(({ onConfirm }) => { void onConfirm() })
    await render()

    const linhaAtiva = [...byTestId('user-row-user-1')!.querySelectorAll('button')].map((b) => b.textContent)
    expect(linhaAtiva).not.toContain('admin.tenant.users.newLink')
    const botao = [...byTestId('user-row-user-3')!.querySelectorAll('button')]
      .find((b) => b.textContent === 'admin.tenant.users.newLink')
    await click(botao ?? null)

    expect(confirmAction).toHaveBeenCalledTimes(1)
    expect(userApiMock.reissue).toHaveBeenCalledWith('user-3')
    await waitFor('invite-link')
    expect(byTestId('invite-link-url')!.textContent).toBe('http://localhost/accept-invite?token=user-3.NOVO')
    expect(byTestId('invite-link')!.textContent).toContain('admin.tenant.users.newLinkCreated:ana@acme.com')
    expect(byTestId('invite-copy')).not.toBeNull()
  })

  it('recusa do backend (convite já aceito) aparece na tela, sem diálogo de link', async () => {
    userApiMock.list.mockResolvedValue([ADMIN, CONVIDADO])
    userApiMock.reissue.mockRejectedValue(Object.assign(
      new Error('This user has already accepted the invitation; remove the user instead'),
      { code: 'INVITATION_ALREADY_ACCEPTED' }))
    vi.mocked(confirmAction).mockImplementation(({ onConfirm }) => { void onConfirm() })
    await render()

    const botao = [...byTestId('user-row-user-3')!.querySelectorAll('button')]
      .find((b) => b.textContent === 'admin.tenant.users.newLink')
    await click(botao ?? null)

    await waitFor('users-error')
    expect(byTestId('users-error')!.textContent).toContain('workspaceUserErrors.INVITATION_ALREADY_ACCEPTED')
    expect(byTestId('invite-link')).toBeNull()
  })
})
