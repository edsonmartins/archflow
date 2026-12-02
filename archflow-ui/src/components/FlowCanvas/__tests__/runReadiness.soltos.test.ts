/** QA8 ED-20: com arestas no fluxo, nó solto barra o Executar no editor (o servidor recusava depois de criar a execução). */
import { describe, it, expect } from 'vitest'
import type { TFunction } from 'i18next'
import { hasRunBlockers, runBlockers, runBlockersMessage } from '../runReadiness'

const t = ((k: string, o?: Record<string, string>) => (o ? `${k}[${Object.values(o).join('|')}]` : k)) as unknown as TFunction
const out = (id: string, label: string) => ({ id, label, componentId: 'output', type: 'output', config: {} })

describe('runReadiness — nós soltos', () => {
  it('com arestas, o nó sem ligação impede o run e é nomeado', () => {
    const blockers = runBlockers([out('a', 'Entrada'), out('b', 'Saída'), out('c', 'Saída 2')],
      [{ sourceId: 'a', targetId: 'b' }])
    expect(blockers.looseNodes).toEqual(['Saída 2'])
    expect(hasRunBlockers(blockers)).toBe(true)
    expect(runBlockersMessage(t, blockers)).toContain('editor.notif.runBlockedLooseNodes["Saída 2"]')
  })

  it('sem nenhuma aresta, roda na ordem de criação: não impede', () => {
    const blockers = runBlockers([out('a', 'Entrada'), out('b', 'Saída')], [])
    expect(blockers.looseNodes).toBeUndefined()
    expect(hasRunBlockers(blockers)).toBe(false)
  })
})
