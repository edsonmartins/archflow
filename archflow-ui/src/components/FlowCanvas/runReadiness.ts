import type { TFunction } from 'i18next'
import { isAnnotationStep, isNotExecutableNode } from './constants'
import {
  CONNECTION_FIELD_BY_BACKEND, MEMORY_ROLE_NATIVE_KEY, NODE_TYPES_WITHOUT_DEFAULT_OPERATION, PANEL_OPERATIONS,
  knowledgeBaseOf,
} from './dataNodeKeys'
import { USER_MESSAGE_FIELD, invalidControlExpressions, withDoubleEquals, type ExpressionProblem } from './controlExpressions'
import { decisionConfigFindings, decisionModelMissing, type DecisionProblem } from './decisionReadiness'
import { branchOptions, missingBranch, undeclaredBranch } from './branches'

/**
 * O que impede o Executar do editor de começar (RCHFLW-11, RCHFLW-92): nós de tipo sem execução e campos que
 * o motor exige e o nó não tem.
 *
 * <p>Sem isto o editor salvava, disparava o run e o usuário só descobria pelo erro da execução — e, no caso
 * dos campos, depois de o painel ter mostrado um valor de exemplo como se estivesse gravado (a Condição
 * aparecia com {@code ${agent.confidence} > 0.8} e o motor recebia {@code {}}).</p>
 */

/**
 * Campos que o motor exige, por tipo de nó, com a chave i18n do rótulo do campo no painel. Cada um é uma
 * recusa real do backend: ControlStep ("'conditionExpression' é obrigatória", "'switchExpression' é
 * obrigatória") e DecisionComponent ("'questions' exige ao menos uma pergunta"). Os casos do Switch não são
 * recusados pelo motor — sem eles todo valor cai no ramo "default" —, mas um Switch sem casos não decide
 * nada, e o painel os trata como parte obrigatória do nó.
 */
export const REQUIRED_NODE_FIELDS: Readonly<Record<string, readonly RequiredField[]>> = {
  condition: [{ key: 'conditionExpression', labelKey: 'editor.properties.fields.expression' }],
  switch: [
    { key: 'switchExpression', labelKey: 'editor.properties.fields.switchExpression' },
    { key: 'switchCases', labelKey: 'editor.properties.fields.switchCases' },
  ],
  decision: [{ key: 'questions', labelKey: 'editor.properties.fields.decisionQuestions' }],
  // O Formulário sem campos é recusado pelo motor antes do primeiro passo (FormStep, RCHFLW-253).
  form: [{ key: 'formFields', labelKey: 'editor.properties.fields.formFields' }],
}

/**
 * Um campo que o motor exige. {@code alternatives} são as chaves nativas do adapter que o motor também aceita no
 * lugar da do designer (um nó escrito em YAML/API com {@code pgvector.dimension}, {@code provider}...): o editor
 * não pode recusar o que o servidor roda (DesignerAdapterKeys.providerOf/translate).
 */
type RequiredField = { key: string; labelKey: string; alternatives?: readonly string[] }
const field = (key: string, label: string, alternatives?: readonly string[]): RequiredField =>
  ({ key, labelKey: `editor.properties.fields.${label}`, alternatives })

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null)

/**
 * O backend de um nó de dados como o motor o resolve (DesignerAdapterKeys.providerOf): o {@code provider} explícito
 * vence o campo do designer.
 */
const backendOf = (config: Record<string, unknown>, designerKey: string) =>
  text(config.provider) ?? text(config[designerKey])

/** Chave nativa da dimensão, por backend (PgVectorStoreAdapter/RedisVectorStoreAdapter/PineconeVectorStoreAdapter). */
const DIMENSION_KEY_BY_BACKEND: Readonly<Record<string, string>> = {
  pgvector: 'pgvector.dimension', redis: 'redis.dimension', pinecone: 'pinecone.dimension',
}

/**
 * O vector store de um nó de dados (RCHFLW-56): o backend, a conexão do servidor que ele exige
 * (LangChainAdapterComponent recusa sem ela, dizendo a propriedade) e a dimensão, que os três adapters exigem
 * (PgVectorStoreAdapter/RedisVectorStoreAdapter/PineconeVectorStoreAdapter.validate).
 */
function vectorStoreFields(backend: string | null, backendField: RequiredField): RequiredField[] {
  if (backend == null) return [backendField]
  const out: RequiredField[] = []
  const conn = CONNECTION_FIELD_BY_BACKEND[backend]
  if (conn) out.push(field(conn, 'serverConnection', [`${backend}.connection`]))
  const dimension = DIMENSION_KEY_BY_BACKEND[backend]
  if (dimension) out.push(field(backend === 'pgvector' ? 'pgDimensions' : 'vectorDimensions', 'dimensions', [dimension]))
  return out
}

/**
 * O embedding local exige os caminhos do modelo e do vocabulário e a dimensão (LocalEmbeddingAdapter.validate). O
 * painel não tem os caminhos: sem eles escritos à mão no nó, a execução falha sempre.
 */
const localEmbeddingFields = (): RequiredField[] => [
  field('local.model.path', 'localModelPath'),
  field('local.vocab.path', 'localVocabPath'),
  field('embeddingDimensions', 'dimensions', ['local.dimension']),
]

/**
 * A operação: os tipos de NODE_TYPES_WITHOUT_DEFAULT_OPERATION recusam sem ela no motor — um padrão inventado faria o
 * "Armazena embeddings" buscar, ou a memória adivinhar entre guardar e ler. O rótulo diz se o painel já tem o campo
 * (a Memória tem, RCHFLW-115; o Vector store ainda não).
 */
const operationField = field('operation', 'operationNotInPanel')
const panelOperationField = field('operation', 'memoryOperation')

/**
 * Obrigatórios que dependem do que o nó já escolheu. Com Base de conhecimento (RCHFLW-55) a busca não usa o vector
 * store, e o chat do RAG herda o provider como um LLM Chat; sem ela, o RagChainAdapter exige os três providers.
 */
/** Os nós cujos campos de vector store uma Base de conhecimento dispensa (ver CONDITIONAL_REQUIRED_FIELDS). */
const KNOWLEDGE_BASE_NODE_TYPES: ReadonlySet<string> = new Set(['rag', 'vector-search'])

export const CONDITIONAL_REQUIRED_FIELDS: Readonly<Record<string, (config: Record<string, unknown>) => RequiredField[]>> = {
  'vector-search': config => (knowledgeBaseOf(config) ? [] : vectorStoreFields(
    backendOf(config, 'vectorBackend'), field('vectorBackend', 'vectorBackend', ['provider']))),
  'vector-store': config => [...vectorStoreFields(
    backendOf(config, 'vectorBackend'), field('vectorBackend', 'vectorBackend', ['provider']))],
  rag: config => {
    if (knowledgeBaseOf(config)) return []
    // No RAG o campo do designer vence a chave nativa (DesignerAdapterKeys.translate: vectorBackend →
    // vectorstore.provider), ao contrário do provider dos outros nós.
    const embedding = text(config.embeddingProvider) ?? text(config['embedding.provider'])
    return [
      field('embeddingProvider', 'embeddingProvider', ['embedding.provider']),
      ...(embedding === 'local' ? localEmbeddingFields() : []),
      ...vectorStoreFields(text(config.vectorBackend) ?? text(config['vectorstore.provider']),
        field('vectorBackend', 'vectorStore', ['vectorstore.provider'])),
      field('llmProvider', 'llmProvider', ['languagemodel.provider']),
    ]
  },
  embedding: config => [
    field('embeddingProvider', 'embeddingProvider', ['provider']),
    ...(backendOf(config, 'embeddingProvider') === 'local' ? localEmbeddingFields() : []),
  ],
  memory: config => [
    field('memoryBackend', 'memoryBackend', ['provider']),
    ...(backendOf(config, 'memoryBackend') === 'redis'
      ? [field('redisConnection', 'serverConnection', ['redis.connection'])] : []),
    // O add guarda a entrada como mensagem, e o motor precisa saber de quem ela é (LangChainAdapterComponent
    // .memoryMessage recusa sem o papel).
    ...(text(config.operation) === 'add' ? [field('memoryRole', 'memoryRole', [MEMORY_ROLE_NATIVE_KEY])] : []),
  ],
  // RCHFLW-116: sem provider o motor usa o http-decisions, que exige o model — sem ele a decisão nem é pedida e,
  // com onError ESCALATE, todo pedido sai pela escalada (decisionReadiness).
  decision: config => (decisionModelMissing(config) ? [field('model', 'decisionModel')] : []),
}

export interface RunCandidateStep {
  id:           string
  label?:       string
  componentId?: string
  type?:        string
  /** A operação no nível do nó — o motor lê config.operation e, sem ela, esta (DefaultFlowStepFactory). */
  operation?:   string
  config?:      Record<string, unknown>
}

export interface RunBlockers {
  /** Nós de tipo sem execução, na ordem do canvas. */
  notExecutable: { id: string; label: string; type: string }[]
  /** Campos obrigatórios vazios: o nó e a chave i18n do rótulo do campo. */
  missing: { id: string; label: string; labelKey: string }[]
  /**
   * Nós (rótulos) de RAG/busca vetorial com campos do vector store vazios, que uma Base de conhecimento dispensaria
   * (QA8): o aviso pedia só o vector store e os providers, e quem tinha uma base não sabia que bastava escolhê-la.
   * Só complementa `missing`; não bloqueia por si.
   */
  knowledgeBaseAlternative?: string[]
  /**
   * Expressões de condition/switch que o motor não avalia ou que leem um passo inexistente (RCHFLW-116) — o
   * servidor recusa o mesmo antes do primeiro passo —, e a "Mensagem do usuário" do LLM Chat pelas mesmas regras
   * (RCHFLW-120). Opcional: quem monta um RunBlockers à mão não precisa dele.
   */
  invalidExpressions?: { id: string; label: string; labelKey: string; problem: ExpressionProblem; fragment: string }[]
  /**
   * Configuração de um nó decision que o DecisionComponent recusa (RCHFLW-116): pergunta sem tipo ou sem critérios,
   * primary/gate que não são perguntas, limiares fora de ordem, provider rules sem a regra de uma pergunta.
   * Opcional, como invalidExpressions.
   */
  invalidDecisions?: { id: string; label: string; labelKey: string; problem: DecisionProblem; subject: string }[]
  /**
   * Arestas cujo ramo o nó de origem não declara (RCHFLW-147): um caso do switch renomeado deixava a aresta no nome
   * antigo, que nenhum valor alcança, e a execução que caía no caso novo terminava COMPLETED sem fazer nada. O
   * motor não pode acusar isso sozinho — o caso casado sem aresta é um fim deliberado. Só com as conexões.
   */
  invalidBranches?: { id: string; label: string; target: string; branch: string; options: string[] }[]
  /**
   * Arestas sem ramo saindo de uma Condição ou de um Switch (RCHFLW-235): o motor as segue sempre, seja qual for o
   * resultado do nó. Só com as conexões.
   */
  missingBranches?: { id: string; label: string; target: string; options: string[] }[]
  /**
   * Conexões para um passo que o documento não tem (RCHFLW-188): o canvas as esconde (o React Flow não desenha
   * aresta sem ponta) e o motor recusa o fluxo inteiro no início. Só com as conexões.
   */
  danglingConnections?: { id: string; label: string; target: string }[]
  /**
   * Um ciclo, com os rótulos dos passos na ordem em que a aresta os percorre e o primeiro repetido no fim
   * (RCHFLW-188): o motor recusa todo fluxo com ciclo, e o editor só dizia depois de "Execução iniciada". Só com
   * as conexões.
   */
  cycle?: string[]
  /**
   * Nós sem nenhuma aresta num fluxo que tem arestas (QA8 ED-20): o servidor recusa o fluxo, mas só depois de criar a
   * execução — cada tentativa deixava uma execução FAILED no histórico, embora o editor já mostrasse o aviso.
   */
  looseNodes?: string[]
  /**
   * O canvas não tem nenhum passo que rode (vazio, ou só notas). O motor recusa ("o fluxo precisa de ao menos um
   * passo"), mas só depois de o editor salvar e criar a execução FAILED (RCHFLW-214). Opcional, como os demais.
   */
  empty?: boolean
}

/** Id fixo do aviso "Execução impedida": um novo substitui o anterior e quem sai da tela o fecha (RCHFLW-214). */
export const RUN_BLOCKED_NOTIFICATION_ID = 'run-blocked'

/** Uma aresta como o documento a guarda (WorkflowData.connections), no recorte que as regras leem. */
export interface RunCandidateConnection {
  sourceId:     string
  targetId:     string
  branch?:      string
  condition?:   string
  isErrorPath?: boolean
}

/** O campo do painel de cada chave do decision, para a mensagem nomear o que o usuário corrige. */
const DECISION_FIELD_LABEL: Readonly<Record<string, string>> = {
  questions: 'decisionQuestions', primary: 'decisionPrimary', gate: 'decisionGate', onError: 'decisionOnError',
  thresholds: 'thresholdAuto', acceptAt: 'decisionAcceptAt', consensus: 'decisionOnDisagree',
  providerOptions: 'decisionRules',
}

/** Vazio para o motor: ausente, texto em branco, lista ou objeto sem nada. */
function isEmpty(value: unknown): boolean {
  if (value == null) return true
  if (typeof value === 'string') return value.trim() === ''
  if (Array.isArray(value)) return value.length === 0
  if (typeof value === 'object') return Object.keys(value as object).length === 0
  return false
}

function kindOf(step: RunCandidateStep): string {
  const raw = [step.componentId, step.type].find(k => typeof k === 'string' && k.trim() !== '')
  return (raw ?? '').trim().toLowerCase()
}

/**
 * {@code connections}: as arestas do fluxo. Sem elas (quem só tem os passos) as regras das arestas — ramo não
 * declarado, destino inexistente, ciclo — não rodam, e o resultado é o de sempre.
 */
export function runBlockers(steps: RunCandidateStep[], connections?: RunCandidateConnection[]): RunBlockers {
  const result: RunBlockers = { notExecutable: [], missing: [], invalidExpressions: [], invalidDecisions: [] }
  if (connections) Object.assign(result, connectionBlockers(steps, connections))
  if (connections && connections.length > 0) {
    const ligados = new Set(connections.flatMap(c => [c.sourceId, c.targetId]))
    const soltos = steps.filter(step => !isAnnotationStep(step) && !ligados.has(step.id))
    if (soltos.length > 0) result.looseNodes = soltos.map(step => step.label?.trim() || step.id)
  }
  const runnable = steps.filter(step => !isAnnotationStep(step))
  if (runnable.length === 0) result.empty = true
  for (const inv of invalidControlExpressions(runnable)) {
    // A "Mensagem do usuário" do LLM Chat (RCHFLW-120) não é obrigatória: o rótulo vem do painel, não da tabela.
    const labelKey = inv.field === USER_MESSAGE_FIELD ? 'editor.properties.fields.userMessage'
      : REQUIRED_NODE_FIELDS[inv.field === 'conditionExpression' ? 'condition' : 'switch'][0].labelKey
    for (const f of inv.findings) result.invalidExpressions!.push({ id: inv.id, label: inv.label, labelKey, ...f })
  }
  for (const step of steps) {
    if (isAnnotationStep(step)) continue
    const label = step.label?.trim() || step.id
    const kind = kindOf(step)
    if (isNotExecutableNode(step)) {
      // O nó inteiro já impede o run; listar os campos dele seria pedir para preencher o que não roda.
      result.notExecutable.push({ id: step.id, label, type: kind })
      continue
    }
    const config: Record<string, unknown> = { ...(step.config ?? {}) }
    if (isEmpty(config.operation) && step.operation != null) config.operation = step.operation
    const required = [
      ...(REQUIRED_NODE_FIELDS[kind] ?? []),
      ...(NODE_TYPES_WITHOUT_DEFAULT_OPERATION.has(kind)
        ? [PANEL_OPERATIONS[kind] ? panelOperationField : operationField] : []),
      ...(CONDITIONAL_REQUIRED_FIELDS[kind]?.(config) ?? []),
    ]
    let missingHere = false
    for (const f of required) {
      if ([f.key, ...(f.alternatives ?? [])].every(k => isEmpty(config[k]))) {
        result.missing.push({ id: step.id, label, labelKey: f.labelKey })
        missingHere = true
      }
    }
    if (missingHere && KNOWLEDGE_BASE_NODE_TYPES.has(kind) && !knowledgeBaseOf(config)) {
      result.knowledgeBaseAlternative = [...(result.knowledgeBaseAlternative ?? []), label]
    }
    if (kind === 'decision') {
      for (const f of decisionConfigFindings(step.config)) {
        result.invalidDecisions!.push({
          id: step.id, label, labelKey: `editor.properties.fields.${DECISION_FIELD_LABEL[f.key]}`,
          problem: f.problem, subject: f.subject,
        })
      }
    }
  }
  return result
}

function connectionBlockers(steps: RunCandidateStep[], connections: RunCandidateConnection[])
  : Pick<RunBlockers, 'invalidBranches' | 'missingBranches' | 'danglingConnections' | 'cycle'> {
  const byId = new Map(steps.map(s => [s.id, s]))
  const labelOf = (id: string) => byId.get(id)?.label?.trim() || id
  const invalidBranches: NonNullable<RunBlockers['invalidBranches']> = []
  const missingBranches: NonNullable<RunBlockers['missingBranches']> = []
  const danglingConnections: NonNullable<RunBlockers['danglingConnections']> = []
  const next = new Map<string, string[]>()
  for (const c of connections) {
    const source = byId.get(c.sourceId)
    if (!source) continue
    if (!byId.has(c.targetId)) {
      danglingConnections.push({ id: source.id, label: labelOf(source.id), target: c.targetId })
      continue
    }
    const kind = kindOf(source)
    const branch = undeclaredBranch(kind, source.config, c)
    if (branch != null) {
      invalidBranches.push({
        id: source.id, label: labelOf(source.id), target: labelOf(c.targetId), branch,
        options: branchOptions(kind, source.config),
      })
    }
    if (missingBranch(kind, c)) {
      missingBranches.push({
        id: source.id, label: labelOf(source.id), target: labelOf(c.targetId),
        options: branchOptions(kind, source.config),
      })
    }
    next.set(source.id, [...(next.get(source.id) ?? []), c.targetId])
  }
  const cycle = findCycle(steps.map(s => s.id), next)
  return {
    invalidBranches, missingBranches, danglingConnections, ...(cycle ? { cycle: cycle.map(labelOf) } : {}),
  }
}

/**
 * O primeiro ciclo do grafo, como caminho fechado (o primeiro id repetido no fim), ou null. Conta toda aresta, a de
 * erro também, como o DefaultFlowValidator do motor; a ordem de visita é a dos passos.
 */
function findCycle(ids: string[], next: Map<string, string[]>): string[] | null {
  const done = new Set<string>()
  const path: string[] = []
  const onPath = new Set<string>()
  const visit = (id: string): string[] | null => {
    if (onPath.has(id)) return [...path.slice(path.indexOf(id)), id]
    if (done.has(id)) return null
    onPath.add(id)
    path.push(id)
    for (const target of next.get(id) ?? []) {
      const found = visit(target)
      if (found) return found
    }
    path.pop()
    onPath.delete(id)
    done.add(id)
    return null
  }
  for (const id of ids) {
    const found = visit(id)
    if (found) return found
  }
  return null
}

export function hasRunBlockers(blockers: RunBlockers): boolean {
  return blockers.notExecutable.length > 0 || blockers.missing.length > 0 || (blockers.looseNodes?.length ?? 0) > 0
    || (blockers.invalidExpressions?.length ?? 0) > 0 || (blockers.invalidDecisions?.length ?? 0) > 0
    || (blockers.invalidBranches?.length ?? 0) > 0 || (blockers.missingBranches?.length ?? 0) > 0
    || (blockers.danglingConnections?.length ?? 0) > 0
    || (blockers.cycle?.length ?? 0) > 0 || blockers.empty === true
}

/** A mensagem do aviso, nomeando cada nó (e o campo): é o que o usuário precisa para corrigir. */
export function runBlockersMessage(t: TFunction, blockers: RunBlockers): string {
  const parts: string[] = []
  if (blockers.empty) parts.push(t('editor.notif.runBlockedEmpty'))
  if (blockers.notExecutable.length > 0) {
    parts.push(t('editor.notif.runBlockedNotExecutable', {
      nodes: blockers.notExecutable.map(n => `"${n.label}" (${n.type})`).join(', '),
    }))
  }
  if (blockers.missing.length > 0) {
    parts.push(t('editor.notif.runBlockedMissing', {
      fields: blockers.missing.map(m => `"${m.label}" → ${t(m.labelKey)}`).join(', '),
    }))
  }
  if (blockers.knowledgeBaseAlternative?.length) {
    parts.push(t('editor.notif.runBlockedOrKnowledgeBase', {
      nodes: blockers.knowledgeBaseAlternative.map(l => `"${l}"`).join(', '),
      knowledgeBase: t('editor.properties.fields.knowledgeBase'),
    }))
  }
  if (blockers.invalidExpressions?.length) {
    parts.push(t('editor.notif.runBlockedInvalidExpression', {
      fields: blockers.invalidExpressions.map(m => `"${m.label}" → ${t(m.labelKey)}: `
        + t(`editor.notif.expressionProblem.${m.problem}`, {
          fragment: m.fragment, root: m.fragment.split('.')[0],
          // O = sozinho ganha a expressão corrigida: "use ==" sem o exemplo deixava o usuário procurando onde.
          ...(m.problem === 'SINGLE_EQUALS' ? { suggestion: withDoubleEquals(m.fragment) } : {}),
        }))
        .join('; '),
    }))
  }
  if (blockers.invalidDecisions?.length) {
    parts.push(t('editor.notif.runBlockedInvalidDecision', {
      fields: blockers.invalidDecisions.map(m => `"${m.label}" → ${t(m.labelKey)}: `
        + t(`editor.notif.decisionProblem.${m.problem}`, { subject: m.subject })).join('; '),
    }))
  }
  if (blockers.invalidBranches?.length) {
    parts.push(t('editor.notif.runBlockedInvalidBranch', {
      edges: blockers.invalidBranches.map(b => t('editor.notif.invalidBranchEdge', {
        source: b.label, target: b.target, branch: b.branch, options: b.options.join(', '),
      })).join('; '),
    }))
  }
  if (blockers.missingBranches?.length) {
    parts.push(t('editor.notif.runBlockedMissingBranch', {
      edges: blockers.missingBranches.map(b => t('editor.notif.missingBranchEdge', {
        source: b.label, target: b.target, options: b.options.join(', '),
      })).join('; '),
    }))
  }
  if (blockers.danglingConnections?.length) {
    parts.push(t('editor.notif.runBlockedDanglingConnection', {
      edges: blockers.danglingConnections.map(d => `"${d.label}" → ${d.target}`).join(', '),
    }))
  }
  if (blockers.looseNodes?.length) {
    parts.push(t('editor.notif.runBlockedLooseNodes', { nodes: blockers.looseNodes.map(l => `"${l}"`).join(', ') }))
  }
  if (blockers.cycle?.length) {
    parts.push(t('editor.notif.runBlockedCycle', { path: blockers.cycle.map(l => `"${l}"`).join(' → ') }))
  }
  return parts.join(' ')
}
