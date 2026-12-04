/**
 * Reteste da QA8 na QA10 (RCHFLW-284), no chat lateral do Copilot:
 *
 * <ul>
 *   <li>CP-01: com a lista de fluxos carregando, o modelo respondia "Você tem 0 fluxos" (1 vez em 3), apesar da regra
 *       "not loaded" no contexto. A caixa de mensagem não envia enquanto a lista carrega.</li>
 * </ul>
 *
 * <p>A biblioteca é um dublê (o índice do v2 importa um .css que o Node do vitest não carrega): o que se prova é o que o
 * app entrega a ela no slot {@code input}.</p>
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { entrarComo } from '../../../lib/__tests__/papeisDeTeste'
import { createElement as h, act, type ComponentType } from 'react'
import { createRoot, type Root } from 'react-dom/client'

const lib = vi.hoisted(() => ({
  sidebar: [] as Record<string, unknown>[],
  input: [] as Record<string, unknown>[],
}))

vi.mock('@copilotkit/react-core/v2', () => ({
  CopilotSidebar: (props: Record<string, unknown>) => { lib.sidebar.push(props); return null },
  CopilotModalHeader: Object.assign(() => null, { Title: () => null, CloseButton: () => null, DrawerLauncher: () => null }),
  CopilotChatInput: (props: Record<string, unknown>) => { lib.input.push(props); return null },
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' } }),
}))

import AppCopilotSidebar from '../AppCopilotSidebar'
import { useWorkflowStore } from '../../../stores/workflow-store'

const roots: Root[] = []
const containers: HTMLElement[] = []

async function mount(element: ReturnType<typeof h>) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  containers.push(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () => { root.render(element) })
}

/** O slot que o app entrega à barra, renderizado como a biblioteca faria. */
async function slot<P>(pick: (props: Record<string, unknown>) => unknown, props: P) {
  await mount(h(AppCopilotSidebar))
  const component = pick(lib.sidebar.at(-1)!) as ComponentType<P>
  expect(component, 'slot entregue à barra').toBeTypeOf('function')
  await mount(h(component as ComponentType<object>, props as object))
}

beforeEach(() => {
  entrarComo('ADMIN')
  lib.sidebar = []; lib.input = []
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  for (const c of containers.splice(0)) c.remove()
})

describe('caixa de mensagem com a lista de fluxos carregando (RCHFLW-284 CP-01)', () => {
  it('não envia enquanto carrega e diz por quê; com a lista carregada, envia', async () => {
    useWorkflowStore.setState({ workflowsStatus: 'loading', workflows: [] })
    const onSubmitMessage = vi.fn()

    await slot(p => p.input, { onSubmitMessage, isRunning: false })

    expect(lib.input.at(-1)!.onSubmitMessage).toBeUndefined()
    expect(lib.input.at(-1)!.textArea).toEqual({ placeholder: 'copilot.chat.waitingWorkflows' })

    await act(async () => { useWorkflowStore.setState({ workflowsStatus: 'loaded', workflows: [] }) })

    expect(lib.input.at(-1)!.onSubmitMessage).toBe(onSubmitMessage)
    expect(lib.input.at(-1)!.textArea).toBeUndefined()
  })

  it('lista que falhou não trava o chat (nada vai carregar sozinho)', async () => {
    useWorkflowStore.setState({ workflowsStatus: 'failed', workflows: [] })
    const onSubmitMessage = vi.fn()

    await slot(p => p.input, { onSubmitMessage })

    expect(lib.input.at(-1)!.onSubmitMessage).toBe(onSubmitMessage)
  })

  it('o slot tem identidade estável (um novo remontaria a caixa e perderia o texto)', async () => {
    await mount(h(AppCopilotSidebar))
    await mount(h(AppCopilotSidebar))
    expect(lib.sidebar[0].input).toBe(lib.sidebar[1].input)
  })
})
