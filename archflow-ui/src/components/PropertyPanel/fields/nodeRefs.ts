import type { Edge, Node } from '@xyflow/react'
import type { FlowNodeData } from '../../FlowCanvas/types'

/**
 * Referências `${id.campo}` para as expressões dos nós de controle.
 *
 * O motor grava a saída de cada passo sob o **id** do nó (`node-<epoch>`), não sob o rótulo —
 * `${triagem.route}` escrito com o nome do nó não resolve e o switch cai em `default` sem erro.
 * Estes helpers existem para o usuário nunca precisar digitar (nem adivinhar) o id.
 */

/** `${id}` ou `${id.campo}` — montado aqui para o JSX não ter de escapar o `${`. */
export function refExpression(id: string, field?: string): string {
  return '${' + id + (field ? `.${field}` : '') + '}'
}

/**
 * O campo que vale referenciar de cada tipo de nó: a decisão expõe `decision` (a resposta da pergunta
 * principal — é por ela que um switch escolhe o ramo) e `route` (AUTO/REVIEW/ESCALATE, a confiança — para
 * separar o que vai a uma pessoa); os nós de controle `branch`; os demais gravam a saída inteira sob o id,
 * então a referência é o próprio `${id}`. Antes a decisão sugeria só `route`, e um switch montado com ela
 * mandava tudo ao default: com o provedor `llm` a rota nunca passa de REVIEW (RCHFLW-219).
 */
export function referenceFields(nodeType: string, config?: Record<string, unknown>): (string | undefined)[] {
  if (nodeType === 'decision') return ['decision', 'route']
  // O Formulário entrega os campos enviados no chat (RCHFLW-253): cada um é uma referência.
  if (nodeType === 'form') {
    const names = Array.isArray(config?.formFields)
      ? config.formFields.map(f => (typeof f === 'object' && f !== null ? (f as { name?: unknown }).name : undefined))
        .filter((n): n is string => typeof n === 'string' && n.trim() !== '').map(n => n.trim())
      : []
    return names.length > 0 ? names : [undefined]
  }
  if (nodeType === 'condition' || nodeType === 'switch') return ['branch']
  return [undefined]
}

export interface UpstreamRef {
  id:      string
  label:   string
  snippet: string
  /** Chave i18n (em editor.properties.fields) que diz para que serve o campo, quando o tipo expõe mais de um. */
  hint?:   string
}

/** O que cada campo da decisão significa — os dois parecem servir para ramificar, e só um responde a pergunta. */
const FIELD_HINTS: Record<string, Record<string, string>> = {
  decision: { decision: 'upstreamRefDecisionAnswer', route: 'upstreamRefDecisionRoute' },
}

/**
 * Todos os nós de onde se chega a `nodeId` pelas arestas (não só os vizinhos diretos: a saída de
 * qualquer passo anterior continua no contexto), do mais próximo para o mais distante.
 */
export function upstreamRefs(
  nodeId: string,
  nodes: Node<FlowNodeData>[],
  edges: Edge[],
): UpstreamRef[] {
  const byId = new Map(nodes.map(n => [n.id, n]))
  const visto = new Set<string>([nodeId])
  const fila = [nodeId]
  const ordem: string[] = []
  while (fila.length > 0) {
    const atual = fila.shift()!
    for (const e of edges) {
      if (e.target === atual && !visto.has(e.source)) {
        visto.add(e.source)
        ordem.push(e.source)
        fila.push(e.source)
      }
    }
  }
  return ordem.flatMap(id => {
    const n = byId.get(id)
    if (!n) return []
    return referenceFields(n.data.nodeType, n.data.config).map(field => ({
      id,
      label:   n.data.label || id,
      snippet: refExpression(id, field),
      hint:    field ? FIELD_HINTS[n.data.nodeType]?.[field] : undefined,
    }))
  })
}
