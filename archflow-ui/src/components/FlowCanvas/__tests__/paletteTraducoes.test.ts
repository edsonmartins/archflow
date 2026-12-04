/**
 * RCHFLW-300: o nó "Orchestrate — Dynamic multi-agent workflow" aparecia em inglês na paleta do editor em português —
 * faltava `nodes.orchestrate` nos idiomas, e o rótulo caía no texto embutido em inglês. Todo nó da paleta precisa da
 * tradução nos dois idiomas; um nó novo sem ela falha aqui.
 */
import { describe, it, expect } from 'vitest'
import ptBR from '../../../i18n/locales/pt-BR.json'
import en from '../../../i18n/locales/en.json'
import { PALETTE_NODES } from '../constants'

type Nos = Record<string, { label?: string; description?: string } | undefined>
const nos = (d: unknown) => (d as { nodes: Nos }).nodes

describe('paleta do editor: rótulo e descrição de cada nó nos dois idiomas (RCHFLW-300)', () => {
  it.each(PALETTE_NODES.map((n) => [n.componentId]))('%s', (componentId) => {
    for (const [idioma, d] of [['pt-BR', ptBR], ['en', en]] as const) {
      expect(nos(d)[componentId]?.label, `${idioma} nodes.${componentId}.label`).toBeTruthy()
      expect(nos(d)[componentId]?.description, `${idioma} nodes.${componentId}.description`).toBeTruthy()
    }
  })

  it('o Orquestrar sai em português', () => {
    expect(nos(ptBR).orchestrate).toEqual({ label: 'Orquestrar', description: 'Fluxo multiagente dinâmico' })
  })
})
