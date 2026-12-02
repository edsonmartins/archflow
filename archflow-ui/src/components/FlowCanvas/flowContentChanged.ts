import type { Edge, Node } from '@xyflow/react'

interface CanvasContent {
  nodes: readonly Node[]
  edges: readonly Edge[]
}

/**
 * Se o que o fluxo executa mudou entre dois estados do canvas — nós (id, tipo, dados) e arestas (pontas, alças,
 * dados) —, ignorando o que é só da tela: seleção, posição, arrasto e medidas (QA8). O aviso "Execução impedida"
 * fala do conteúdo; com o array comparado por referência, o clique que selecionava o nó para corrigi-lo o fechava.
 */
export function flowContentChanged(prev: CanvasContent, next: CanvasContent): boolean {
  if (prev.nodes !== next.nodes) {
    if (prev.nodes.length !== next.nodes.length) return true
    for (let i = 0; i < next.nodes.length; i++) {
      const a = prev.nodes[i]
      const b = next.nodes[i]
      if (a.id !== b.id || a.type !== b.type || a.data !== b.data) return true
    }
  }
  if (prev.edges !== next.edges) {
    if (prev.edges.length !== next.edges.length) return true
    for (let i = 0; i < next.edges.length; i++) {
      const a = prev.edges[i]
      const b = next.edges[i]
      if (a.id !== b.id || a.source !== b.source || a.target !== b.target || a.sourceHandle !== b.sourceHandle
        || a.targetHandle !== b.targetHandle || a.data !== b.data || a.label !== b.label) return true
    }
  }
  return false
}
