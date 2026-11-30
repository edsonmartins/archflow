/**
 * RCHFLW-218: o "Estado a julgar" da Decisão aceita o que o motor aceita — um modelo de texto com ${...} ou um
 * objeto JSON. Antes só aceitava JSON, e quem seguia a dica e escrevia `${id-da-entrada}` levava "JSON inválido".
 *
 * (Cabeçalho herdado do teste das regras:) O provedor `rules` precisa de onde escrever as regras no painel da Decisão.
 *
 * <p>O motor entrega ao provedor `providerOptions.<id>` e o `RulesDecisionProvider` lê dali `rules`
 * — sem o campo, escolher `rules` no painel dava sempre "sem regras para a pergunta". Aqui: o campo
 * só aparece para `rules`, grava em providerOptions.rules.rules e preserva as outras chaves.</p>
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { fireEvent, within } from '@testing-library/dom'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string) => k,
    i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' },
  }),
}))

import { DecisionFields } from '../fields/DecisionFields'
import type { FlowNodeData } from '../../FlowCanvas/types'
import ptBR from '../../../i18n/locales/pt-BR.json'
import en from '../../../i18n/locales/en.json'

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const RULES_LABEL = 'editor.properties.fields.decisionRules'

let root: Root | null = null
let container: HTMLDivElement

function data(config: Record<string, unknown>): FlowNodeData {
  return { label: 'Triagem', componentId: 'decision', nodeType: 'decision', status: 'idle', config } as FlowNodeData
}

async function render(config: Record<string, unknown>, update = vi.fn()) {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(h(MantineProvider, null, h(DecisionFields, { nodeData: data(config), update })))
  })
  return { view: within(container), update }
}

const STATE_LABEL = 'editor.properties.fields.decisionState'

describe('DecisionFields — estado a julgar (RCHFLW-218)', () => {
  beforeEach(() => {
    ;(globalThis as any).ResizeObserver = ResizeObserverStub
    ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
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
  })

  afterEach(async () => {
    await act(async () => { root?.unmount() })
    root = null
    container?.remove()
  })

  async function digitar(texto: string, config: Record<string, unknown> = { provider: 'llm' }) {
    const { view, update } = await render(config)
    const field = view.getByLabelText(STATE_LABEL) as HTMLTextAreaElement
    await act(async () => { fireEvent.change(field, { target: { value: texto } }) })
    return { view, update, field }
  }

  it('${id} sozinho é gravado como modelo de texto, sem erro', async () => {
    const { view, update } = await digitar('${node-123}')
    expect(update).toHaveBeenLastCalledWith('state', '${node-123}')
    expect(view.queryByText('editor.properties.fields.decisionInvalidJson')).toBeNull()
  })

  it('texto misto com ${...} também é modelo de texto', async () => {
    const { update } = await digitar('Cliente: ${node-123} — plano ${cliente.plano}')
    expect(update).toHaveBeenLastCalledWith('state', 'Cliente: ${node-123} — plano ${cliente.plano}')
  })

  it('objeto JSON continua sendo gravado como objeto', async () => {
    const { update } = await digitar('{"mensagem": "${node-123}"}')
    expect(update).toHaveBeenLastCalledWith('state', { mensagem: '${node-123}' })
  })

  it('o que começa com { ou [ ainda exige JSON válido', async () => {
    const { view, update } = await digitar('{"mensagem": ')
    expect(update).not.toHaveBeenCalledWith('state', expect.anything())
    expect(view.getByText('editor.properties.fields.decisionInvalidJson')).toBeTruthy()
  })

  it('um estado de texto já gravado aparece como está, sem aspas de JSON', async () => {
    const { view } = await render({ provider: 'llm', state: '${node-123}' })
    expect((view.getByLabelText(STATE_LABEL) as HTMLTextAreaElement).value).toBe('${node-123}')
  })

  it('as Perguntas continuam só JSON: texto solto é recusado', async () => {
    const { view, update } = await render({ provider: 'llm' })
    const field = view.getByLabelText(/editor\.properties\.fields\.decisionQuestions/) as HTMLTextAreaElement
    await act(async () => { fireEvent.change(field, { target: { value: '${node-123}' } }) })
    expect(update).not.toHaveBeenCalledWith('questions', expect.anything())
  })

  it.each([['pt-BR', ptBR], ['en', en]])('a dica (%s) diz que aceita texto com ${...} ou objeto JSON', (_, loc) => {
    const hint = (loc as any).editor.properties.fields.decisionStateHint as string
    expect(hint).toContain('${')
    expect(hint).toMatch(/JSON/)
  })
})
