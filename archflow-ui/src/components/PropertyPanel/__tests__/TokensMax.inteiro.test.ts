/**
 * RCHFLW-279 — "Tokens máx." com decimal. O campo tinha {@code allowDecimal={false}}: o Mantine descartava a vírgula
 * enquanto se digitava e "12,7" virava 127 no campo e no fluxo — dez vezes o valor, sem aviso. Agora o decimal fica
 * visível, não é gravado, o campo mostra o erro e o Salvar/Executar recusam (lib/invalidDrafts, como o JSON inválido).
 *
 * <p>O NumberInput aqui é o do Mantine de verdade (o defeito mora na formatação dele), e a digitação é tecla a tecla,
 * como no navegador.</p>
 *
 * <p>Revisão QA10: com zero à direita ("12,50") o Mantine entrega a string "12.50", e o aviso que "12,5" acendeu
 * apagava — o campo mostrava "12.50", o Salvar passava e o fluxo ficava com 12.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement as h, act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string) => k,
    i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' },
  }),
}))
vi.mock('../useWorkflowConfig', () => ({
  useWorkflowConfig: () => ({
    providers: [{ id: 'openrouter', displayName: 'OpenRouter', group: 'Cloud', requiresApiKey: true,
      supportsStreaming: true, platformDefault: true,
      models: [{ id: 'openai/gpt-6-luna', name: 'GPT-6 Luna', contextWindow: 128000, maxTemperature: 2 }] }],
    patterns: [], personas: [], governance: [], mcpServers: [], loading: false,
  }),
}))
vi.mock('../useCatalog', () => ({
  useCatalog: () => ({ agents: [], assistants: [], tools: [], usingFallback: false }),
}))
vi.mock('../../../services/catalog-api', () => ({
  catalogApi: { listProviders: () => Promise.resolve([{ id: 'openrouter', displayName: 'OpenRouter', kind: 'provider' }]) },
}))

import { AgentFields } from '../fields/AgentFields'
import { IntegerNumberInput } from '../fields/IntegerNumberInput'
import { FlowDefaultsPanel } from '../FlowDefaultsPanel'
import { resetChatProvidersCache } from '../useChatProviders'
import { useWorkflowStore } from '../../../stores/workflow-store'
import { rascunhosInvalidos } from '../../../lib/invalidDrafts'
import type { FlowNodeData } from '../../FlowCanvas/types'

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

let root: Root | null = null
let container: HTMLDivElement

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
  resetChatProvidersCache()
  useWorkflowStore.setState({ currentWorkflow: { configuration: { llmConfig: {} } } as any })
})

afterEach(() => {
  act(() => { root?.unmount() })
  root = null
  container?.remove()
  useWorkflowStore.setState({ currentWorkflow: null })
})

async function montar(el: ReturnType<typeof h>) {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => { root!.render(h(MantineProvider, null, el)) })
  await act(async () => { await Promise.resolve(); await Promise.resolve() })
}

function campoTokens(): HTMLInputElement {
  const label = Array.from(container.querySelectorAll('label'))
    .find(l => l.textContent?.startsWith('editor.properties.fields.maxTokens'))
  expect(label).toBeDefined()
  return document.getElementById(label!.htmlFor) as HTMLInputElement
}

/** Digita tecla a tecla no fim do campo, como o navegador entrega ao react-number-format. */
async function digitar(input: HTMLInputElement, texto: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  for (const ch of texto) {
    await act(async () => {
      const novo = input.value + ch
      setter.call(input, novo)
      input.setSelectionRange(novo.length, novo.length)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
}

async function apagar(input: HTMLInputElement) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  while (input.value.length > 0) {
    await act(async () => {
      const novo = input.value.slice(0, -1)
      setter.call(input, novo)
      input.setSelectionRange(novo.length, novo.length)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
}

describe('Tokens máx. com decimal (RCHFLW-279)', () => {
  it('LLM Chat: "12,7" não vira 127 — fica no campo com o erro, não é gravado e o Salvar recusa', async () => {
    const calls: [string, unknown][] = []
    const nodeData: FlowNodeData = { label: 'LLM', componentId: 'llm-chat', nodeType: 'llm-chat', status: 'idle',
      config: {} }
    await montar(h(AgentFields, { nodeData, update: (k: string, v: unknown) => { calls.push([k, v]) },
      isAssistant: false, nodeId: 'n-1' }))

    await digitar(campoTokens(), '12,7')

    const gravados = calls.filter(([k]) => k === 'maxTokens').map(([, v]) => v)
    expect(gravados).not.toContain(127)
    expect(gravados).not.toContain(12.7)
    expect(campoTokens().value).not.toBe('127')
    expect(container.textContent).toContain('editor.properties.fields.maxTokensInteger')
    expect(rascunhosInvalidos()).toContain('editor.properties.fields.maxTokens')

    // Sair do campo (o Mantine ajusta o valor no blur) não grava nem apaga o aviso.
    await act(async () => { campoTokens().focus(); campoTokens().blur() })
    expect(calls.filter(([k]) => k === 'maxTokens').map(([, v]) => v)).not.toContain(127)
    expect(container.textContent).toContain('editor.properties.fields.maxTokensInteger')
    expect(rascunhosInvalidos()).toContain('editor.properties.fields.maxTokens')

    // Corrigido para um inteiro: grava e o aviso sai.
    await apagar(campoTokens())
    await digitar(campoTokens(), '13')
    expect(calls.filter(([k]) => k === 'maxTokens').map(([, v]) => v).at(-1)).toBe(13)
    expect(container.textContent).not.toContain('editor.properties.fields.maxTokensInteger')
    expect(rascunhosInvalidos()).toEqual([])
  })

  it('Padrões do fluxo: o mesmo campo não grava 127 a partir de "12.7"', async () => {
    await montar(h(FlowDefaultsPanel))

    await digitar(campoTokens(), '12.7')

    const llm = (useWorkflowStore.getState().currentWorkflow?.configuration as any)?.llmConfig ?? {}
    expect(llm.maxTokens).not.toBe(127)
    expect(llm.maxTokens).not.toBe(12.7)
    expect(campoTokens().value).not.toBe('127')
    expect(container.textContent).toContain('editor.properties.fields.maxTokensInteger')
    expect(rascunhosInvalidos()).toContain('editor.properties.fields.maxTokens')
  })

  it('LLM Chat: "12,50" (zero à direita) mantém o aviso, o Salvar recusa e o gravado fica o 12 de antes da vírgula', async () => {
    const calls: [string, unknown][] = []
    const nodeData: FlowNodeData = { label: 'LLM', componentId: 'llm-chat', nodeType: 'llm-chat', status: 'idle',
      config: {} }
    await montar(h(AgentFields, { nodeData, update: (k: string, v: unknown) => { calls.push([k, v]) },
      isAssistant: false, nodeId: 'n-1' }))

    await digitar(campoTokens(), '12,50')
    await act(async () => { campoTokens().focus(); campoTokens().blur() })

    expect(calls.filter(([k]) => k === 'maxTokens').map(([, v]) => v)).toEqual([1, 12])
    expect(campoTokens().value).toBe('12.50')
    expect(container.textContent).toContain('editor.properties.fields.maxTokensInteger')
    expect(rascunhosInvalidos()).toContain('editor.properties.fields.maxTokens')
  })

  it('Padrões do fluxo: "12,50" mantém o aviso e o fluxo fica com o 12 de antes da vírgula', async () => {
    await montar(h(FlowDefaultsPanel))

    await digitar(campoTokens(), '12,50')
    await act(async () => { campoTokens().focus(); campoTokens().blur() })

    const llm = (useWorkflowStore.getState().currentWorkflow?.configuration as any)?.llmConfig ?? {}
    expect(llm.maxTokens).toBe(12)
    expect(campoTokens().value).toBe('12.50')
    expect(container.textContent).toContain('editor.properties.fields.maxTokensInteger')
    expect(rascunhosInvalidos()).toContain('editor.properties.fields.maxTokens')
  })

  it('o campo não repassa nada ao pai enquanto houver separador — nem "12." nem "12.50"', async () => {
    const recebidos: (number | string)[] = []
    // O pai grava como o gravarNumero/patchNumber: número ou vazio; o espião vê tudo o que chega.
    function Pai() {
      const [valor, setValor] = useState<number | string>('')
      return h(IntegerNumberInput, { label: 'editor.properties.fields.maxTokens', decimalError: 'inteiro', value: valor,
        onChange: (v: number | string) => {
          recebidos.push(v)
          if (typeof v === 'number' || v === '') setValor(v)
        } })
    }
    await montar(h(Pai))

    await digitar(campoTokens(), '12,50')
    await act(async () => { campoTokens().focus(); campoTokens().blur() })

    expect(recebidos).toEqual([1, 12])
    expect(container.textContent).toContain('inteiro')
  })
})
