/**
 * RCHFLW-227: as alças de ligação não podem ficar dentro do cartão do nó.
 *
 * <p>O cartão ({@code .af-node-card}) tem {@code overflow: hidden} para o filete colorido respeitar o canto
 * arredondado. Com as alças dentro dele, a metade de fora era recortada até a borda interna: no navegador, o centro
 * da alça de saída caía na borda do cartão, e puxar dali arrastava o nó em vez de criar a ligação. jsdom não faz
 * layout, então o teste prende a estrutura que evita o recorte: alças fora do elemento que recorta.</p>
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { ReactFlowProvider } from '@xyflow/react'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' } }),
}))

import { ShapedNode } from '../nodes/ShapedNode'
import type { FlowNodeData } from '../types'

let root: Root | null = null
let container: HTMLDivElement

async function render(category: string, nodeType: string) {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  const data = { label: 'Nó', componentId: nodeType, nodeType, status: 'idle', config: {} } as unknown as FlowNodeData
  await act(async () => {
    root!.render(h(MantineProvider, null,
      h(ReactFlowProvider, null, h(ShapedNode, { id: 'n1', data, selected: false, category } as any))))
  })
}

describe('ShapedNode — alças fora do cartão recortado (RCHFLW-227)', () => {
  beforeEach(() => {
    ;(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
    ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
    window.matchMedia ??= ((q: string) => ({
      matches: false, media: q, onchange: null,
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
      dispatchEvent: () => false,
    })) as any
  })

  afterEach(async () => {
    await act(async () => { root?.unmount() })
    root = null
    container?.remove()
  })

  it.each([['agent', 'llm-chat'], ['io', 'output'], ['control', 'decision']])(
    'nó %s: as duas alças existem e nenhuma fica dentro de um ancestral com overflow hidden', async (cat, type) => {
      await render(cat, type)

      const alcas = [...container.querySelectorAll<HTMLElement>('.react-flow__handle')]
      expect(alcas.map(a => a.classList.contains('source') ? 'source' : 'target').sort()).toEqual(['source', 'target'])
      for (const alca of alcas) {
        expect(alca.closest('.af-node-card')).toBeNull()
        for (let el = alca.parentElement; el && el !== container; el = el.parentElement) {
          expect(el.style.overflow).not.toBe('hidden')
        }
      }
      expect(container.querySelector('.af-node-card')).not.toBeNull()
    })
})
