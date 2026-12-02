/**
 * A expressão de um nó de controle — {@code conditionExpression} do condition, {@code switchExpression} do switch —
 * no formato que o motor avalia e lendo passos que o fluxo tem (RCHFLW-116).
 *
 * <p>O avaliador do motor é permissivo: um operando sem {@code ${}} é procurado como variável e, se não existe,
 * vira o próprio texto. O "Gerar com IA" montou {@code ticket.urgente == true}, que compara a string
 * "ticket.urgente" com true e dá sempre false — o pedido urgente seguia para o LLM, sem erro nem aviso. Esta é a
 * mesma regra do servidor ({@code ControlExpressionRules}, archflow-core), e os dois leem os mesmos casos em
 * {@code __tests__/controlExpressionCases.json}: a gramática abaixo é cópia da do {@code ConditionEvaluator}.</p>
 *
 * <p>A regra, e por que ela não recusa entrada legítima:</p>
 * <ul>
 *   <li>MALFORMED — fora da gramática (operando operador operando, unidos por && ou ||);</li>
 *   <li>BARE_OPERAND — operando da condição que não é {@code ${caminho}}, texto entre aspas, número nem
 *       true/false;</li>
 *   <li>UNKNOWN_STEP — {@code ${X.campo}} em que nenhum prefixo é id de passo nem campo declarado no nó Entrada
 *       (ioFields) e X não é raiz que o servidor grava (input, step, llm, archflow, __archflow, approvalPayload,
 *       payload, vendax). Um {@code ${nome}} sem ponto é aceito: as chaves do JSON de entrada viram variáveis e só
 *       existem na execução. O campo aninhado de uma chave da entrada ({@code ${ticket.urgente}}) resolve na execução,
 *       mas só se distingue de uma variável inventada quando a chave está nos campos esperados da Entrada — é o
 *       contrato que o fluxo já declara, e a forma que funciona com qualquer entrada;</li>
 *   <li>TEXT_OUTPUT_FIELD — {@code ${X.campo}} em que X é um LLM Chat: a saída dele é o texto da resposta;</li>
 *   <li>NO_REFERENCE — switch sem nenhum {@code ${…}}: o valor é sempre o mesmo;</li>
 *   <li>SINGLE_EQUALS — operando com {@code =} sozinho fora de aspas ({@code ${input} = 'x'}): a gramática não tem
 *       {@code =}, e a mensagem do BARE_OPERAND mandava escrever {@code ${…}} a quem já tinha escrito, sem dizer que
 *       faltava o {@code ==} (RCHFLW-133).</li>
 *   <li>MALFORMED_TEMPLATE — na "Mensagem do usuário" do LLM Chat (userMessage, RCHFLW-120), um `${` que não fecha,
 *       vazio ou aninhado: o literal iria ao modelo. É o {@code MessageTemplate} do servidor.</li>
 * </ul>
 */

export type ExpressionProblem =
  'MALFORMED' | 'BARE_OPERAND' | 'UNKNOWN_STEP' | 'TEXT_OUTPUT_FIELD' | 'NO_REFERENCE' | 'SINGLE_EQUALS' | 'MALFORMED_TEMPLATE'

export interface ExpressionFinding {
  problem:  ExpressionProblem
  /** O operando, o caminho ou a expressão inteira, conforme o problema. */
  fragment: string
}

/**
 * O que o fluxo oferece às referências: os ids dos passos, quais deles têm saída de texto e as chaves da entrada do
 * run declaradas nos nós Entrada (ioFields).
 */
export interface FlowRefs {
  stepIds:           ReadonlySet<string>
  textOutputStepIds: ReadonlySet<string>
  inputFields?:      ReadonlySet<string>
}

/** As chaves de expressão por tipo de nó de controle. */
export const CONTROL_EXPRESSION_FIELD: Readonly<Record<string, 'conditionExpression' | 'switchExpression'>> = {
  condition: 'conditionExpression',
  switch:    'switchExpression',
}

/**
 * Raízes que o servidor grava fora dos ids dos passos (RunInputSeeding, DefaultFlowExecutor, ExecutionKeys): também o
 * approvalPayload da aprovação e, no invoke do VendaX (AgentFlowRunner), o payload como objeto e as chaves vendax.*.
 */
export const ENGINE_ROOTS: ReadonlySet<string> = new Set([
  'input', 'step', 'llm', 'archflow', '__archflow', 'approvalPayload', 'payload', 'vendax',
])

/** Os nós de chat: a saída é a String da resposta (AdapterNodeTypes, ChatTurn). */
export const TEXT_OUTPUT_NODE_TYPES: ReadonlySet<string> = new Set(['llm-chat', 'llm-streaming', 'chat'])

// A gramática do ConditionEvaluator, linha a linha.
const COMPARISON = /^(.+?)\s*(==|!=|>=|<=|>|<)\s*(.+)$/
const CONTAINS = /^(.+?)\s+contains\s+(.+)$/i
const PLACEHOLDER = /^\$\{(.+)}$/
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/
const VAR = /\$\{([^}]+)}/g

/** splitTopLevel do avaliador: divide pelo operador fora de aspas; operador solto (parte vazia) lança. */
function splitTopLevel(expr: string, operator: string): string[] {
  const parts: string[] = []
  let start = 0
  let quote = ''
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i]
    if (quote) {
      if (c === quote) quote = ''
      continue
    }
    if (c === "'" || c === '"') {
      quote = c
      continue
    }
    if (expr.startsWith(operator, i)) {
      parts.push(expr.substring(start, i))
      i += operator.length - 1
      start = i + 1
    }
  }
  parts.push(expr.substring(start))
  if (parts.length > 1 && parts.some(p => p.trim() === '')) throw new Error(`malformed around ${operator}`)
  return parts
}

/** ConditionEvaluator.isWellFormed. */
export function isWellFormed(condition: string): boolean {
  const expr = condition.trim()
  if (expr === '') return true
  try {
    let parts = splitTopLevel(expr, '||')
    if (parts.length === 1) parts = splitTopLevel(expr, '&&')
    if (parts.length > 1) return parts.every(p => isWellFormed(p.trim()))
  } catch {
    return false
  }
  const contains = CONTAINS.exec(expr)
  if (contains) return contains[1].trim() !== '' && contains[2].trim() !== ''
  const m = COMPARISON.exec(expr)
  if (m) return m[1].trim() !== '' && m[3].trim() !== ''
  return !/(==|!=|>=|<=|>|<)/.test(expr) && !/\bcontains\b/i.test(expr)
}

function checkPath(path: string, refs: FlowRefs, out: ExpressionFinding[]) {
  if (path === '') {
    out.push({ problem: 'BARE_OPERAND', fragment: '${}' })
    return
  }
  if (!path.includes('.')) return
  // O prefixo mais longo que é id de passo decide: o avaliador procura a chave inteira antes de descer.
  let prefix = path
  for (;;) {
    if (refs.stepIds.has(prefix)) {
      if (prefix !== path && refs.textOutputStepIds.has(prefix)) {
        out.push({ problem: 'TEXT_OUTPUT_FIELD', fragment: path })
      }
      return
    }
    if (refs.inputFields?.has(prefix)) return
    const dot = prefix.lastIndexOf('.')
    if (dot <= 0) break
    prefix = prefix.substring(0, dot)
  }
  if (!ENGINE_ROOTS.has(path.substring(0, path.indexOf('.')))) out.push({ problem: 'UNKNOWN_STEP', fragment: path })
}

/**
 * O texto com cada {@code =} sozinho trocado por {@code ==} — fora de aspas e de ${…}, e sem ser parte de ==, !=, >=
 * ou <=. Igual ao texto quando não há nenhum: é o teste do SINGLE_EQUALS e a sugestão da mensagem
 * (ControlExpressionRules.withDoubleEquals).
 */
export function withDoubleEquals(text: string): string {
  let out = ''
  let quote = ''
  let braces = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    out += c
    if (quote) {
      if (c === quote) quote = ''
    } else if (braces > 0) {
      if (c === '}') braces--
    } else if (c === "'" || c === '"') {
      quote = c
    } else if (c === '$' && text[i + 1] === '{') {
      braces++
      out += '{'
      i++
    } else if (c === '=') {
      const before = i > 0 ? text[i - 1] : ' '
      const after = i + 1 < text.length ? text[i + 1] : ' '
      if (!'=!<>'.includes(before) && after !== '=') out += '='
    }
  }
  return out
}

function checkOperand(token: string, refs: FlowRefs, out: ExpressionFinding[]) {
  const t = token.trim()
  if (withDoubleEquals(t) !== t) {
    out.push({ problem: 'SINGLE_EQUALS', fragment: t })
    return
  }
  const placeholder = PLACEHOLDER.exec(t)
  if (placeholder) {
    const path = placeholder[1].trim()
    // "${a}x${b}" casa com o placeholder, mas o avaliador procuraria a chave "a}x${b".
    if (/[{}$]/.test(path)) out.push({ problem: 'BARE_OPERAND', fragment: t })
    else checkPath(path, refs, out)
    return
  }
  const quoted = t.length >= 2 && ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"')))
  if (quoted || /^(true|false)$/i.test(t) || NUMBER.test(t)) return
  out.push({ problem: 'BARE_OPERAND', fragment: t })
}

function checkConditionPart(expr: string, refs: FlowRefs, out: ExpressionFinding[]) {
  const alternatives = splitTopLevel(expr, '||')
  if (alternatives.length > 1) {
    alternatives.forEach(a => checkConditionPart(a.trim(), refs, out))
    return
  }
  const conjuncts = splitTopLevel(expr, '&&')
  if (conjuncts.length > 1) {
    conjuncts.forEach(c => checkConditionPart(c.trim(), refs, out))
    return
  }
  const contains = CONTAINS.exec(expr)
  if (contains) {
    checkOperand(contains[1], refs, out)
    checkOperand(contains[2], refs, out)
    return
  }
  const m = COMPARISON.exec(expr)
  if (m) {
    checkOperand(m[1], refs, out)
    checkOperand(m[3], refs, out)
    return
  }
  checkOperand(expr, refs, out)
}

/** As recusas de uma conditionExpression; em branco não é aqui (é campo obrigatório). */
export function checkCondition(expression: string, refs: FlowRefs): ExpressionFinding[] {
  const expr = expression.trim()
  if (expr === '') return []
  if (!isWellFormed(expr)) return [{ problem: 'MALFORMED', fragment: expr }]
  const out: ExpressionFinding[] = []
  checkConditionPart(expr, refs, out)
  return out
}

/** As recusas de uma switchExpression: um template com ao menos um ${…}. */
export function checkSwitch(expression: string, refs: FlowRefs): ExpressionFinding[] {
  if (expression.trim() === '') return []
  const out: ExpressionFinding[] = []
  const found = [...expression.matchAll(VAR)]
  for (const m of found) checkPath(m[1].trim(), refs, out)
  if (found.length === 0) out.push({ problem: 'NO_REFERENCE', fragment: expression.trim() })
  return out
}

/**
 * O campo da "Mensagem do usuário" dos nós de chat (RCHFLW-120): a chave que o painel grava e que a ponte do servidor
 * lê (LangChainAdapterComponent.USER_MESSAGE_KEY — o NoDeChatDoDesignerTest confere as duas).
 */
export const USER_MESSAGE_FIELD = 'userMessage'

/**
 * Os caminhos das referências de um template, na ordem e sem repetir — o MessageTemplate.references do servidor. Um
 * `${` que não fecha, vazio ou com outro `$`/chave dentro não é referência: devolve o trecho como malformado.
 */
export function templateReferences(template: string): { paths: string[] } | { malformed: string } {
  const paths: string[] = []
  let i = 0
  while (i < template.length) {
    const open = template.indexOf('${', i)
    if (open < 0) break
    const close = template.indexOf('}', open + 2)
    if (close < 0) return { malformed: template.substring(open) }
    const path = template.substring(open + 2, close).trim()
    // "${a${b}}" fecha na primeira chave e leria a chave "a${b".
    if (path === '' || path.includes('$') || path.includes('{')) return { malformed: template.substring(open, close + 1) }
    if (!paths.includes(path)) paths.push(path)
    i = close + 1
  }
  return { paths }
}

/**
 * As recusas de uma "Mensagem do usuário" (ControlExpressionRules.checkTemplate): texto livre, sem operador, e texto
 * sem referência é literal. Cada caminho, pelas regras das condições.
 */
export function checkTemplate(template: string, refs: FlowRefs): ExpressionFinding[] {
  if (template.trim() === '') return []
  const parsed = templateReferences(template)
  if ('malformed' in parsed) return [{ problem: 'MALFORMED_TEMPLATE', fragment: parsed.malformed }]
  const out: ExpressionFinding[] = []
  for (const path of parsed.paths) checkPath(path, refs, out)
  return out
}

/** Um passo do canvas como os validadores o leem (o mesmo recorte do runBlockers). */
export interface ControlCandidateStep {
  id:           string
  label?:       string
  componentId?: string
  type?:        string
  config?:      Record<string, unknown>
}

const kindsOf = (step: ControlCandidateStep) =>
  [step.componentId, step.type].filter((k): k is string => typeof k === 'string').map(k => k.trim().toLowerCase())

/** O tipo que decide, como no motor (PortableFlowStepFactory.kindOf): o componentId, senão o type. */
const kindOf = (step: ControlCandidateStep) => kindsOf(step)[0] ?? ''

/** Os campos esperados de um nó Entrada (ioFields), aparados; vazio para outro tipo de nó. */
export function declaredInputFields(step: ControlCandidateStep): string[] {
  if (!kindsOf(step).includes('input')) return []
  const raw = step.config?.ioFields
  if (!Array.isArray(raw)) return []
  return raw.filter((f): f is string => typeof f === 'string').map(f => f.trim()).filter(f => f !== '')
}

/** As cadeias do state do decision (StateTemplate resolve as referências delas), em qualquer profundidade. */
function stateStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(stateStrings)
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(stateStrings)
  return []
}

/** Os textos de um passo cujas referências o motor resolve (e cuja referência sem valor falha o passo). */
function resolvedTexts(step: ControlCandidateStep): string[] {
  const kind = kindOf(step)
  const out: string[] = []
  const control = CONTROL_EXPRESSION_FIELD[kind]
  const expression = control ? step.config?.[control] : undefined
  if (typeof expression === 'string') out.push(expression)
  const message = step.config?.[USER_MESSAGE_FIELD]
  if (typeof message === 'string' && kindsOf(step).some(k => TEXT_OUTPUT_NODE_TYPES.has(k))) out.push(message)
  if (kind === 'decision') out.push(...stateStrings(step.config?.state))
  return out
}

/**
 * Os campos declarados nas Entradas (ioFields) que alguma referência do fluxo lê — condition, switch, a "Mensagem do
 * usuário" do chat, o state do decision e a {@code condition} escrita à mão numa aresta ({@code edgeConditions}).
 * É o que o Executar avisa quando a entrada não traz (RCHFLW-189): o copiloto declara ioFields em toda Entrada, e
 * o aviso "uma condição que compare um deles falha o passo" saía para campos que nada lê, num fluxo que terminava
 * normalmente com texto livre. O systemPrompt e os textos da aprovação não resolvem referências e não contam.
 *
 * <p>Um campo é lido pelas três formas que o {@code ConditionEvaluator} resolve até a chave do JSON de entrada: a
 * raiz ({@code ${campo}}), o id de uma Entrada ({@code ${receber.campo}} — a Entrada repassa a entrada, e é a forma
 * do gate do RCHFLW-123) e {@code ${input.campo}} (RunInputSeeding grava o objeto inteiro em {@code input}). Contar
 * só a raiz apagava o aviso justamente no fluxo para o qual ele foi feito.</p>
 */
export function referencedInputFields(
  steps: readonly ControlCandidateStep[],
  edgeConditions: readonly string[] = [],
): string[] {
  const declared = new Set(steps.flatMap(declaredInputFields))
  if (declared.size === 0) return []
  const inputRoots = new Set(['input', ...steps.filter(s => kindsOf(s).includes('input')).map(s => s.id)])
  const read = new Set<string>()
  for (const text of [...steps.flatMap(resolvedTexts), ...edgeConditions]) {
    for (const m of text.matchAll(VAR)) {
      const segments = m[1].split('.').map(p => p.trim())
      read.add(segments[0])
      if (segments.length > 1 && inputRoots.has(segments[0])) read.add(segments[1])
    }
  }
  return [...declared].filter(f => read.has(f))
}

/**
 * Se o fluxo lê a entrada do run (RCHFLW-243): tem um nó Entrada — ele repassa a entrada ao passo seguinte — ou alguma
 * referência que o motor resolve lê a raiz {@code input} ({@code ${input}}, {@code ${input.campo}}), inclusive a
 * {@code condition} escrita à mão numa aresta. É o que faz o Copilot pedir a entrada antes de rodar, como o modal do
 * Rodar; um fluxo que não lê nada roda sem ela.
 */
export function readsRunInput(steps: readonly ControlCandidateStep[], edgeConditions: readonly string[] = []): boolean {
  if (steps.some(s => kindsOf(s).includes('input'))) return true
  for (const text of [...steps.flatMap(resolvedTexts), ...edgeConditions]) {
    for (const m of text.matchAll(VAR)) {
      if (m[1].split('.')[0].trim() === 'input') return true
    }
  }
  return false
}

/** Os ids, os nós de saída de texto e os campos de entrada declarados de um conjunto de passos. */
export function flowRefsOf(steps: readonly ControlCandidateStep[]): FlowRefs {
  return {
    stepIds: new Set(steps.map(s => s.id)),
    textOutputStepIds: new Set(steps.filter(s => kindsOf(s).some(k => TEXT_OUTPUT_NODE_TYPES.has(k))).map(s => s.id)),
    inputFields: new Set(steps.flatMap(declaredInputFields)),
  }
}

/** As recusas da expressão de um nó (vazio para nó que não é de controle ou sem expressão). */
export function controlExpressionFindings(
  nodeType: string, config: Record<string, unknown> | undefined, refs: FlowRefs,
): ExpressionFinding[] {
  const field = CONTROL_EXPRESSION_FIELD[nodeType]
  const raw = field ? config?.[field] : undefined
  if (typeof raw !== 'string') return []
  return nodeType === 'condition' ? checkCondition(raw, refs) : checkSwitch(raw, refs)
}

export interface InvalidControlExpression {
  id:       string
  label:    string
  field:    'conditionExpression' | 'switchExpression' | typeof USER_MESSAGE_FIELD
  findings: ExpressionFinding[]
}

/**
 * Os nós de controle com expressão recusada, na ordem do canvas. As anotações ficam de fora pelo chamador (não são
 * passos), e os ids delas não contam como referência.
 */
export function invalidControlExpressions(steps: readonly ControlCandidateStep[]): InvalidControlExpression[] {
  const refs = flowRefsOf(steps)
  const out: InvalidControlExpression[] = []
  for (const step of steps) {
    const kind = kindOf(step)
    const label = step.label?.trim() || step.id
    const findings = controlExpressionFindings(kind, step.config, refs)
    if (findings.length > 0) out.push({ id: step.id, label, field: CONTROL_EXPRESSION_FIELD[kind], findings })
    const message = userMessageFindings(step, refs)
    if (message.length > 0) out.push({ id: step.id, label, field: USER_MESSAGE_FIELD, findings: message })
  }
  return out
}

/**
 * As recusas da "Mensagem do usuário" de um nó de chat (vazio para outro tipo ou sem o campo). O chat é o tipo do nó,
 * como a saída de texto em flowRefsOf: o motor decide o adapter de chat pelo type, não pelo componentId.
 */
export function userMessageFindings(step: ControlCandidateStep, refs: FlowRefs): ExpressionFinding[] {
  const raw = step.config?.[USER_MESSAGE_FIELD]
  if (typeof raw !== 'string' || !kindsOf(step).some(k => TEXT_OUTPUT_NODE_TYPES.has(k))) return []
  return checkTemplate(raw, refs)
}

/**
 * O motivo em inglês, para o agente do copiloto: ele lê a recusa e corrige na rodada seguinte. Diz a forma certa,
 * e não só o que está errado — sem isso o modelo repete a mesma expressão com outra grafia.
 */
export function describeFindingForAgent(f: ExpressionFinding): string {
  const root = f.fragment.split('.')[0]
  switch (f.problem) {
    case 'MALFORMED':
      return `"${f.fragment}" is not in the evaluator grammar: <operand> <op> <operand> with op one of `
        + '==, !=, >, >=, <, <=, contains, joined by && or || (no parentheses)'
    case 'BARE_OPERAND':
      return `"${f.fragment}" is not a value: reference data as \${<nodeId>.<field>} or \${input}, quote text `
        + `('…'), or use a number/true/false — without \${} the evaluator compares the literal text and never branches`
    case 'UNKNOWN_STEP':
      return `\${${f.fragment}}: no node in this flow has the id "${root}" — a node's output lives under its node id `
        + `(from addNode), never its label; if "${root}" is a key of the run input JSON, declare it in the input `
        + `node's ioFields (configureNode on the input node: {"ioFields": ["${root}"]})`
    case 'TEXT_OUTPUT_FIELD':
      return `\${${f.fragment}}: "${root}" is an llm-chat node, whose output is the reply TEXT with no fields — `
        + `compare \${${root}} (e.g. \${${root}} contains 'URGENT'), or classify with a decision node and read `
        + `\${<decisionId>.decision} / branch on its route`
    case 'NO_REFERENCE':
      return `switch expression "${f.fragment}" reads no \${…}: its value never changes — use e.g. \${<decisionId>.decision}`
    case 'SINGLE_EQUALS':
      return `"${f.fragment}" uses a single = , which does not compare: write == ("${withDoubleEquals(f.fragment)}")`
    case 'MALFORMED_TEMPLATE':
      return `"${f.fragment}" is not a reference: write \${<path>} with the brace closed and a path inside (e.g. `
        + '${<inputNodeId>}); text outside ${} goes to the model as is'
  }
}
