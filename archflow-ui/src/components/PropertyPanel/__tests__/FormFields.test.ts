/**
 * O nó Formulário (RCHFLW-253): o painel grava os campos no formato do FormData que o FormStep do servidor lê, diz
 * quando o nó roda e aponta o que o servidor recusaria; o Executar e o copiloto seguem as mesmas regras.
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

import { FormFields, formFieldProblems } from '../fields/FormFields'
import { referenceFields } from '../fields/nodeRefs'
import { validateNodeConfig } from '../../copilot/nodeConfigKeys'
import { runBlockers } from '../../FlowCanvas/runReadiness'
import { PALETTE_NODES, NOT_EXECUTABLE_NODE_TYPES } from '../../FlowCanvas/constants'
import type { FlowNodeData } from '../../FlowCanvas/types'
import ptBR from '../../../i18n/locales/pt-BR.json'
import en from '../../../i18n/locales/en.json'

let root: Root | null = null
let container: HTMLDivElement

function data(config: Record<string, unknown>): FlowNodeData {
  return { label: 'Seus dados', componentId: 'form', nodeType: 'form', status: 'idle', config } as FlowNodeData
}

async function render(config: Record<string, unknown>, update = vi.fn()) {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(h(MantineProvider, null, h(FormFields, { nodeId: 'pedido', nodeData: data(config), update })))
  })
  return within(container)
}

beforeEach(() => {
  ;(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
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

describe('FormFields — painel do nó Formulário', () => {
  it('diz quando o nó roda e avisa que sem campos o fluxo não executa', async () => {
    const view = await render({})
    expect(view.getByTestId('form-runs-when').textContent).toBe('editor.properties.fields.formRunsWhen')
    expect(view.getByTestId('form-no-fields')).toBeTruthy()
  })

  it('adicionar campo grava a lista no formato do FormData', async () => {
    const update = vi.fn()
    const view = await render({ formFields: [{ name: 'email', type: 'email', required: true }] }, update)

    await act(async () => { fireEvent.click(view.getByTestId('form-add-field')) })

    expect(update).toHaveBeenCalledWith('formFields', [
      { name: 'email', type: 'email', required: true },
      { name: 'campo2', type: 'text', required: false },
    ])
  })

  it('editar o rótulo e remover um campo regravam a lista', async () => {
    const update = vi.fn()
    const view = await render({ formFields: [{ name: 'a', type: 'text' }, { name: 'b', type: 'number' }] }, update)

    await act(async () => {
      fireEvent.change(view.getByTestId('form-field-label-0'), { target: { value: 'Seu nome' } })
    })
    expect(update).toHaveBeenLastCalledWith('formFields', [
      { name: 'a', type: 'text', required: false, label: 'Seu nome' },
      { name: 'b', type: 'number', required: false },
    ])

    await act(async () => { fireEvent.click(view.getByTestId('form-field-remove-0')) })
    expect(update).toHaveBeenLastCalledWith('formFields', [{ name: 'b', type: 'number', required: false }])
  })

  it('a seleção mostra as opções; nome repetido e seleção sem opções são apontados no campo', async () => {
    const view = await render({ formFields: [
      { name: 'plano', type: 'select', options: [] },
      { name: 'plano', type: 'text' },
    ] })

    expect(view.getByTestId('form-field-options-0')).toBeTruthy()
    expect(view.queryByTestId('form-field-options-1')).toBeNull()
    expect(view.getByTestId('form-field-problem-0').textContent).toBe('editor.properties.fields.formSelectNoOptions')
    expect(view.getByTestId('form-field-problem-1').textContent).toBe('editor.properties.fields.formFieldDuplicate')
  })

  it('formFieldProblems segue a regra do FormStep', () => {
    expect(formFieldProblems([{ name: ' ', type: 'text' }])).toEqual([{ index: 0, key: 'formFieldNoName' }])
    expect(formFieldProblems([{ name: 's', type: 'select', options: [{ value: 'a', label: 'a' }] }])).toEqual([])
  })
})

describe('nó Formulário fora do painel', () => {
  it('está na paleta, executa e tem textos nos dois idiomas', () => {
    expect(PALETTE_NODES.map(n => n.componentId)).toContain('form')
    expect(NOT_EXECUTABLE_NODE_TYPES.has('form')).toBe(false)
    for (const locale of [ptBR, en] as any[]) {
      expect(locale.nodes.form.label).toBeTruthy()
      for (const key of ['formRunsWhen', 'formTitle', 'formFields', 'formNoFields', 'formAddField']) {
        expect(locale.editor.properties.fields[key], key).toBeTruthy()
      }
      expect(Object.keys(locale.editor.properties.fields.formFieldTypes)).toEqual(['text', 'number', 'email', 'select'])
    }
  })

  it('o Executar do editor recusa o Formulário sem campos, como o servidor', () => {
    const semCampos = runBlockers([{ id: 'pedido', label: 'Seus dados', componentId: 'form', config: {} }])
    expect(semCampos.missing).toEqual([
      { id: 'pedido', label: 'Seus dados', labelKey: 'editor.properties.fields.formFields' },
    ])
    const comCampos = runBlockers([{ id: 'pedido', componentId: 'form', config: { formFields: [{ name: 'e' }] } }])
    expect(comCampos.missing).toEqual([])
  })

  it('o copiloto grava os campos só na forma que o FormStep lê', () => {
    expect(validateNodeConfig('form', {
      formTitle: 'Dados', formFields: [{ name: 'email', type: 'email', required: true }],
    }).ok).toBe(true)
    const semOpcoes = validateNodeConfig('form', { formFields: [{ name: 'p', type: 'select' }] })
    expect(semOpcoes.ok).toBe(false)
    expect(validateNodeConfig('form', { formFields: [] }).ok).toBe(false)
    expect(validateNodeConfig('form', { formTitle: 'Olá ${input}' }).ok).toBe(false)
  })

  it('as referências do nó são os campos do formulário', () => {
    expect(referenceFields('form', { formFields: [{ name: 'email' }, { name: 'plano' }] })).toEqual(['email', 'plano'])
    expect(referenceFields('form', {})).toEqual([undefined])
  })
})
