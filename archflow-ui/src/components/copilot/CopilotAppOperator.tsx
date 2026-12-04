import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { COPILOT_GENERATE_AGENT_ID, REPORT_GAP_TOOL } from './CopilotGenerateBridge'
import { notifications } from '@mantine/notifications'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { useAgentContext, useFrontendTool, type JsonSerializable } from '@copilotkit/react-core/v2'
import { api, workflowApi, type WorkflowSummary } from '../../services/api'
import { knowledgeApi, type KnowledgeBase } from '../../services/knowledge-api'
import { useFlowStore, type CanvasOp } from '../FlowCanvas/store/useFlowStore'
import { useWorkflowStore, workflowsTenantGeneration } from '../../stores/workflow-store'
import { newNodeId } from '../FlowCanvas/nodePlacement'
import { NOT_EXECUTABLE_NODE_TYPES } from '../FlowCanvas/constants'
import { branchOptions } from '../FlowCanvas/branches'
import { conflictingEdge } from '../FlowCanvas/parallelEdges'
import { KNOWLEDGE_BASE_KEY, KNOWLEDGE_NODE_TYPES } from '../FlowCanvas/dataNodeKeys'
import {
    CONTROL_EXPRESSION_FIELD, USER_MESSAGE_FIELD, controlExpressionFindings, describeFindingForAgent, flowRefsOf,
    userMessageFindings,
    type ExpressionProblem,
} from '../FlowCanvas/controlExpressions'
import {
    decisionAutoUnreachable, decisionConfigFindings, decisionModelMissing, decisionProviderOf,
    describeDecisionFindingForAgent, type DecisionFinding,
} from '../FlowCanvas/decisionReadiness'
import {
    applyConfig, configKeysSummary, COPILOT_NODE_TYPES, isAnnotationType, parseConfigArg, validateNodeConfig,
    visibleConfig, REDACTED, type ConfigValueType, type ValidatedConfig,
} from './nodeConfigKeys'
import { confirmCopilotNodeRemoval } from './confirmCopilotRemoval'
import CopilotClockContext from './CopilotClockContext'
import { usePermissions } from '../../lib/permissions'
import { useAuthStore } from '../../stores/auth-store'
import { mensagemTraduzida } from '../../lib/serverMessages'
import i18next from 'i18next'
import { productionRunBlockedMessage, productionRunCheck } from '../../lib/runTarget'
import { toExecuteBody } from '../../lib/runInput'
import { hasRunBlockers, RUN_BLOCKED_NOTIFICATION_ID } from '../FlowCanvas/runReadiness'
import { readsRunInput } from '../FlowCanvas/controlExpressions'
import { LONG_NOTIFICATION_STYLES } from '../../lib/longNotification'

/** page key -> route. Exposed to the agent so it can navigate by name. */
const ROUTES: Record<string, string> = {
    dashboard: '/',
    workflows: '/workflows',
    editor: '/editor',
    executions: '/executions',
    conversations: '/conversations',
    approvals: '/approvals',
    templates: '/templates',
    knowledge: '/knowledge',
    // marketplace removido — decisão 0.2 do plano de homologação (rota desativada em App.tsx)
    'dynamic-workflow': '/playground/orchestration',
    // O Agent lab e a Voz estão no menu e faltavam aqui (QA8 CP-07): "abra o Agent lab" abria o AG-UI Runner ou o
    // Copilot, e "abra a tela de Voz" anunciava a abertura e ficava no Início.
    'agent-lab': '/playground/agent',
    voice: '/playground/voice',
    'ag-ui': '/playground/ag-ui',
    copilot: '/playground/copilot',
}

/**
 * O nome de cada página no menu, nos dois idiomas, para o agente casar o que o usuário diz ("Fluxos", "Agent lab",
 * "Voz") com a chave. Sem isso ele respondia que "Voz" não existia e listava nomes que não são os do menu.
 * Cada nome é o do item do menu (PAGE_NAV_KEYS) em pt-BR e em en — um teste confere com os dois locales: o menu passou
 * a dizer "Fluxo dinâmico" e este mapa seguiu com "Workflow Dinâmico", que o agente repetia (RCHFLW-300).
 */
export const PAGE_MENU_NAMES: Record<string, string> = {
    dashboard: 'Início / Home',
    workflows: 'Fluxos / Workflows',
    editor: 'Editor',
    executions: 'Execuções / Executions',
    conversations: 'Conversas / Conversations',
    approvals: 'Aprovações / Approvals',
    templates: 'Modelos / Templates',
    knowledge: 'Conhecimento / Knowledge',
    'dynamic-workflow': 'Fluxo dinâmico / Dynamic Workflow',
    'agent-lab': 'Agent lab',
    voice: 'Voz / Voice',
    'ag-ui': 'AG-UI Runner',
    copilot: 'Copilot',
}

/**
 * A chave do i18n do item do menu (AppLayout) de cada página. O chat e o toast do navigateTo mostram o nome do menu no
 * idioma da interface: o chat mostrava a chave crua («executions», «dynamic-workflow») e o toast, os dois idiomas
 * juntos («Execuções / Executions») — RCHFLW-275, RCHFLW-300.
 */
export const PAGE_NAV_KEYS: Record<string, string> = {
    dashboard: 'nav.dashboard',
    workflows: 'nav.workflows',
    editor: 'nav.editor',
    executions: 'nav.executions',
    conversations: 'nav.conversations',
    approvals: 'nav.approvals',
    templates: 'nav.templates',
    knowledge: 'nav.knowledge',
    'dynamic-workflow': 'nav.dynamicFlow',
    'agent-lab': 'nav.agentLab',
    voice: 'nav.voice',
    'ag-ui': 'nav.aguiRunner',
    copilot: 'nav.copilot',
}

/**
 * O nome do menu da página que o agente pediu — pela chave ou pela rota, que o navigateTo também aceita. Página que
 * não existe fica como veio: o navigateTo a recusa.
 */
export function pageMenuLabel(page: string, t: (key: string) => string): string {
    const key = Object.prototype.hasOwnProperty.call(PAGE_NAV_KEYS, page)
        ? page
        : Object.keys(ROUTES).find(k => ROUTES[k] === page)
    return key && PAGE_NAV_KEYS[key] ? t(PAGE_NAV_KEYS[key]) : page
}

/** O fluxo que o agente quis dizer: o id exato, o id sem o prefixo "wf-" (QA8 CP-08) ou o nome. */
export function resolveWorkflowRef<W extends { id: string; name: string }>(ref: string, workflows: readonly W[])
    : W | undefined {
    const wanted = ref.trim()
    if (!wanted) return undefined
    const lower = wanted.toLowerCase()
    return workflows.find(w => w.id === wanted)
        ?? workflows.find(w => w.id === `wf-${wanted}`)
        ?? workflows.find(w => w.name.trim().toLowerCase() === lower)
}

/** A lista do store como o agente a vê (e o resolveWorkflowRef a lê): sem nome, o id no lugar. */
function workflowRefs(workflows: readonly WorkflowSummary[]) {
    return workflows.map((w) => ({ id: w.id, name: w.name ?? w.id, stepCount: w.stepCount }))
}

/** A 1ª frase da recusa, para o toast: o resto (instrução ao modelo) ficava à vista do usuário (QA8 CP-09). */
export function firstSentence(text: string): string {
    const m = /^(.+?[.!?])(\s|$)/.exec(text.trim())
    return m ? m[1] : text.trim()
}

type NavigateToParams = { page: string }
type RunWorkflowParams = { workflowId: string; input?: string }
type ShowStatusParams = { message: string }
type ReportGapParams = { capability: string }

/**
 * O showStatus também no chat (RCHFLW-189). O modelo o usa como resposta final — ele encerra o laço (followUp:false)
 * — e a mensagem só saía no toast: o chat lateral ficava com a pergunta do usuário e nada mais, sem dizer o que o
 * copiloto fez. A app não registrava renderização de ferramenta, então a chamada não aparecia na conversa.
 */
export function StatusInChat({ args }: { args: Partial<ShowStatusParams> }) {
    const message = typeof args?.message === 'string' ? args.message.trim() : ''
    if (!message) return null
    return <div data-testid="copilot-status-message" style={{ whiteSpace: 'pre-wrap' }}>{message}</div>
}
/**
 * O navigateTo e o runWorkflow no chat (RCHFLW-242). Com followUp:false eles encerravam o laço: "abra as execuções e
 * me diga quantas falharam" navegava e o turno terminava sem texto nenhum. Agora o modelo continua depois deles
 * (followUp padrão) e a ação aparece na conversa, como a do showStatus.
 */
export function NavigationInChat({ args }: { args: Partial<NavigateToParams> }) {
    const { t } = useTranslation()
    const page = typeof args?.page === 'string' ? args.page.trim() : ''
    if (!page) return null
    return <div data-testid="copilot-navigation-message">
        {t('copilot.tools.opening', { page: pageMenuLabel(page, t) })}
    </div>
}

export function RunInChat({ args }: { args: Partial<RunWorkflowParams> }) {
    const { t } = useTranslation()
    const id = typeof args?.workflowId === 'string' ? args.workflowId.trim() : ''
    if (!id) return null
    return <div data-testid="copilot-run-message">{t('copilot.tools.running', { workflowId: id })}</div>
}

type CreateFlowParams = { name?: string }
type AddNodeParams = { nodeType: string; label?: string; config?: unknown; insertBefore?: string }
type ConnectNodesParams = { sourceId: string; targetId: string; branch?: string }
type ConfigureNodeParams = { nodeId: string; config?: unknown; label?: unknown }
type RemoveNodeParams = { nodeId: string }
type RemoveEdgeParams = { sourceId: string; targetId: string; branch?: string }

/*
 * Resultados devolvidos ao agente. O CopilotKit serializa o retorno do handler (JSON) e o põe no histórico
 * como a mensagem role:tool daquela chamada; é por ele que o agente fica sabendo o id de cada nó criado.
 */
type CanvasNodeRef = { id: string; label: string; nodeType: string }
type CanvasEdgeRef = { sourceId: string; targetId: string; branch?: string }
/**
 * Recusa devolvida ao agente (e não lançada): um erro encerraria o laço sem followUp, e é o resultado com o
 * que vale (ids, arestas, chaves de config) que deixa o agente corrigir na rodada seguinte.
 */
export type ToolRefusal = {
    ok: false
    error: string
    nodes?: CanvasNodeRef[]
    edges?: CanvasEdgeRef[]
    nodeTypes?: readonly string[]
    allowedKeys?: Record<string, ConfigValueType>
    /** O usuário recusou a remoção de um nó dele (removeNode): o agente não deve insistir. */
    declined?: boolean
}
export type CreateFlowResult = { workflowId: string; name: string } | ToolRefusal
export type AddNodeResult =
    | {
        ok: true; id: string; nodeType: string; label: string; queued: boolean
        /** Com insertBefore: o nó antes do qual entrou e quantas arestas passaram a chegar nele. */
        insertedBefore?: string; rewiredEdges?: number
    }
    | ToolRefusal
export type ConnectNodesResult =
    | { ok: true; sourceId: string; targetId: string; branch?: string; queued: boolean }
    | { ok: false; error: string; nodes?: CanvasNodeRef[]; branches?: string[] }
export type ConfigureNodeResult =
    | { ok: true; nodeId: string; label: string; config: Record<string, unknown>; queued: boolean }
    | ToolRefusal
export type RemoveNodeResult = { ok: true; nodeId: string; removedEdges: number; queued: boolean } | ToolRefusal
export type ReportGapResult = { ok: true; capability: string } | ToolRefusal
export type RemoveEdgeResult =
    | {
        ok: true; sourceId: string; targetId: string; removed: number; queued: boolean
        /** Os ramos das arestas que saíram: o agente vê o que tirou, não só quantas. */
        removedBranches?: string[]
    }
    | ToolRefusal

/**
 * Por que a ligação não pode ser feita, se uma das pontas é uma anotação do canvas. Sticky note, moldura e
 * divisor não têm handles nem executam (o motor os ignora): uma aresta neles some do desenho e do fluxo.
 */
function annotationError(sourceId: string, targetId: string, nodes: CanvasNodeRef[]): string | undefined {
    const byId = new Map(nodes.map(n => [n.id, n]))
    for (const id of [sourceId, targetId]) {
        const node = byId.get(id)
        if (node && isAnnotationType(node.nodeType)) {
            return `node ${id} is a ${node.nodeType} (canvas annotation) and cannot be connected`
        }
    }
    return undefined
}

type AgentMessageLike = { id: string; role: string; toolCalls?: { id: string }[] }
/**
 * O que o CopilotKit entrega como 2º argumento do handler (FrontendToolHandlerContext). `signal` é abortado pelo
 * stopAgent() — o Parar do chat.
 */
type ToolContext = {
    toolCall?: { id: string }; agent?: { agentId?: string; messages?: AgentMessageLike[] }; signal?: AbortSignal
}

/**
 * Quanto o runWorkflow espera a releitura da lista de fluxos antes de recusar com "a lista não pôde ser lida" (revisão
 * do retrabalho do RCHFLW-307). O request() não tem prazo: com o GET parado o handler ficava preso, o chat sem envio e
 * sem Parar, e quando o GET voltava o fluxo rodava e a tela navegava para a execução, muito depois do pedido. 5 s
 * cobrem uma lista lenta; a leitura segue no ar para as telas, só a ferramenta deixa de esperar por ela.
 */
export const RUN_LIST_REREAD_TIMEOUT_MS = 5000

/**
 * Id da mensagem do assistente que trouxe esta chamada — identifica o lote. Todas as chamadas de um lote
 * vêm na mesma mensagem e o CopilotKit as executa em sequência; sem contexto (chamada direta), undefined.
 */
function batchOf(ctx?: ToolContext): string | undefined {
    const callId = ctx?.toolCall?.id
    if (!callId) return undefined
    return ctx?.agent?.messages?.find(m => m.role === 'assistant' && m.toolCalls?.some(c => c.id === callId))?.id
}

type QueuedAdd = Extract<CanvasOp, { kind: 'add' }>

/**
 * Os nós da fila que o próximo canvas vai criar: com destino (o fluxo que o createFlow acabou de criar),
 * só os marcados para ele — os de outro fluxo não existirão neste.
 */
function queuedAdds(): QueuedAdd[] {
    const { pendingCanvasOps, pendingCanvasTarget: target } = useFlowStore.getState()
    return pendingCanvasOps.filter((op): op is QueuedAdd => op.kind === 'add' && !!op.id
        && (!target || op.workflowId === target))
}

function queuedNodeRefs(): CanvasNodeRef[] {
    return queuedAdds().map(op => ({ id: op.id!, label: op.label ?? op.nodeType, nodeType: op.nodeType }))
}

/** Reescreve a fila sem passar pelo enqueue (que carimbaria o destino de novo). */
function rewriteQueue(fn: (ops: CanvasOp[]) => CanvasOp[]) {
    useFlowStore.setState(s => ({ pendingCanvasOps: fn(s.pendingCanvasOps) }))
}

/**
 * Como classificar e ramificar, para o agente (RCHFLW-116). Na 1ª rodada ele escrevia `ticket.urgente == true` depois
 * de um llm-chat; na 2ª, montou um decision sem provider nem model e ramificou por AUTO/ESCALATE. As duas falharam em
 * silêncio: sem model o http-decisions (o padrão) nem decide e, com onError ESCALATE, todo pedido escala; e a rota é a
 * CONFIANÇA da resposta (RoutePolicy), não a categoria — um pedido comum e um urgente, respondidos com a mesma
 * confiança, seguem a mesma rota. O ramo vem da resposta, que o DecisionComponent devolve em `answers` (montar), e a
 * rota fica como portão de confiança. Os exemplos usam só campos que o componente grava e a gramática do avaliador
 * (ConditionEvaluator / controlExpressions); o provedor é o `llm`, o único que roda sem um model que ninguém tem como
 * escolher (não há catálogo de modelos de decisão), e cujo teto de confiança (0,89) nunca chega ao AUTO padrão (0,9).
 */
const EXPRESSION_RULES: string[] = [
    'To classify and then branch, use a decision node and branch on its ANSWER with a condition or switch node right '
        + 'after it. The decision route (AUTO/REVIEW/ESCALATE) is the CONFIDENCE of the answer, not the category: an '
        + 'urgent and an ordinary request answered with the same confidence get the same route, so never branch the '
        + 'categories on the route.',
    'Decision provider: set "provider":"llm" (the platform LLM as classifier) and leave "model" out to inherit the '
        + 'platform model. Do not use http-decisions or langchain4j-decisions unless the user gave you a decision model '
        + 'id: they refuse to run without "model" and there is no model catalog to pick one from — never invent a model. '
        + 'With provider llm the confidence is capped at 0.89, below thresholds.auto 0.9: the AUTO route never happens, '
        + 'so an AUTO edge is never followed.',
    'Decision output, under its node id D: ${D.answers.<qid>.result} (noul: true/false), ${D.answers.<qid>.choice} '
        + '(choice: the option), ${D.answers.<qid>.score} (score: the level index), ${D.answers.<qid>.confidence}; '
        + '${D.decision} is the value of the "primary" question (the option of a choice — but the PROBABILITY of a noul, '
        + 'so read a noul through answers.<qid>.result); ${D.route} and ${D.confidence} come from the minimum confidence '
        + 'over the "gate" questions (default: all). A failed decision has route ESCALATE, decision null and no answers.',
    // RCHFLW-123: depois do falhar fechado, a referência que falta derruba o passo. A decisão que falhou não grava
    // answers (e a recusada não tem choice/result), então o switch em answers.<qid>.choice com default ao humano
    // passou a terminar FAILED em vez de chegar ao humano. Só decision (nulo) e route existem nesse caso.
    'The human path must read ${D.decision} or ${D.route}, never only ${D.answers.<qid>...}: after a failed or '
        + 'refused decision ${D.answers.<qid>.choice} and ${D.answers.<qid>.result} do not exist, so a switch or '
        + 'condition that depends only on them FAILS the step instead of reaching the human. Switch on ${D.decision} '
        + '(null when the decision failed: it falls in the "default" edge) — never switch on '
        + '${D.answers.<qid>.choice} — and give a condition on answers the "|| ${D.route} == \'ESCALATE\'" part. '
        // O route é a menor confiança só das perguntas do gate: a recusa fora dele não escala, e a condition
        // que lê essa pergunta falharia apesar do || ESCALATE.
        + 'A failed decision always has route ESCALATE; a refused question only escalates when it is in "gate" '
        + '(default: all), so put in "gate" every question the condition reads.',
    'Example — "send urgent requests to a human, answer the others with an LLM": decision D with config '
        + '{"provider":"llm","questions":{"assunto":{"type":"choice","instructions":"Qual o assunto do pedido?",'
        + '"criteria":{"financeiro":"cobrança, pagamento","suporte_tecnico":"defeito, sistema fora do ar",'
        + '"outro":"qualquer outro assunto"}},"urgente":{"type":"noul","instructions":"O pedido é urgente?",'
        + '"criteria":{"true":"algo parado ou fora do ar, prazo vencendo","false":"dúvida ou pedido que pode esperar"}}},'
        + '"primary":"assunto","gate":["urgente"]}; then a condition C with conditionExpression '
        + '"${D.answers.urgente.result} == true || ${D.route} == \'ESCALATE\'"; connectNodes D -> C without branch, '
        + 'C -> approval with branch "true", C -> llm-chat with branch "false", and approval -> a second llm-chat '
        + 'that answers the approved request (see the approval rule). The ESCALATE part sends a failed or '
        + 'low-confidence (< 0.5) decision to the human: a failure never becomes the ordinary path. Each llm-chat gets '
        + '{"userMessage":"${<inputNodeId>}"} (see the llm-chat userMessage rule).',
    'Example by category: primary = a choice question, then a switch with switchExpression "${D.decision}" and '
        + 'switchCases = the options, one per line; connect one edge per case (branch = the case) and the "default" '
        + 'edge to the human (a failed decision has decision null and falls in default; without a "default" edge a '
        + 'value with no case FAILS the step). The decision route edges '
        + '(connectNodes branch AUTO/REVIEW/ESCALATE from the decision itself) are only a confidence gate.',
    // RCHFLW-155: com várias categorias indo para a mesma resposta automática, o modelo economizava arestas pondo
    // essas categorias no default — e a decisão que falhou (nula, cai no default) recebia resposta automática.
    'Several cases going to the SAME node: declare every case in switchCases and connect one edge per case to that '
        + 'node, each with its own branch (S -> auto with branch "media", then S -> auto with branch "baixa"; two '
        + 'edges to one target are fine). Never route the ordinary cases through "default" to save edges: "default" '
        + 'is where a failed decision falls, so it goes to the human even when a case also goes there (S -> approval '
        + 'with branch "alta" and S -> approval with branch "default"). A branch leads to ONE node (the engine runs '
        + 'every node a branch reaches, so "default" to the approval and to the auto-reply still answers the '
        + 'customer alone): to move a branch, first removeEdge it passing that branch, then connect it elsewhere. '
        + 'removeEdge without branch is refused when the pair holds several branches.',
    'conditionExpression grammar: <operand> <op> <operand> with op ==, !=, >, >=, <, <= or contains, joined by && or '
        + "||, no parentheses. Each operand is ${path}, quoted text ('urgent'), a number or true/false — never a bare "
        + 'word (ticket.urgente == true compares the literal text and never branches).',
    'A path starts with the id (from addNode, never the label) of a node that runs before: ${<nodeId>} is its whole '
        + 'output, ${<nodeId>.<field>} a field of it. llm-chat output is the reply TEXT, with no fields: compare '
        + "${<llmId>} contains 'URGENT' (tell it in systemPrompt to answer with that word), or use a decision node. "
        + 'A top-level key of the run input JSON is ${<key>}; a nested field of it, ${<key>.<field>}, needs <key> '
        + 'declared in the input node ioFields. ${input} is the output of the previous step.',
    'A condition/switch reference with no value at run time FAILS the step — it never picks a branch. The run input '
        + 'is often the customer\'s free text, and then ${<inputNodeId>.valor} does not exist. To compare a value the '
        + 'customer writes in the text (an amount, a date, a quantity), extract it first: a decision node with a '
        + 'choice question about it (one option per range, plus one for "not stated") or a score question, then a '
        + 'switch on ${<decisionId>.decision} whose default goes to the approval (see the refund example below). '
        + 'Never ask an llm-chat for the number to compare it with >, >=, < or <=: it answers 1.500, 1.500,00 or '
        + 'R$ 900 — the last two fail the step, and 1.500 reads as 1.5 and picks the wrong branch. Compare an input '
        + 'field directly only when the run input is JSON carrying it, declared in the input node ioFields.',
    'Example — "refund requests above 500 reais need the manager\'s approval; below, answer automatically" (the amount '
        + 'comes in the customer text): decision D with config {"provider":"llm","questions":{"valor":{"type":"choice",'
        + '"instructions":"Qual o valor do reembolso pedido?","criteria":{"acima_de_500":"mais de R$ 500",'
        + '"ate_500":"R$ 500 ou menos","sem_valor":"o pedido não diz o valor"}}},"primary":"valor"}; then a switch S '
        + 'with switchExpression "${D.decision}" and switchCases "ate_500"; connectNodes S -> llm-chat with branch '
        + '"ate_500" and S -> approval with branch "default" (acima_de_500, sem_valor and a failed decision fall in '
        + 'default), then approval -> an llm-chat that answers the approved refund. Never ${<inputNodeId>.valor} > 500 '
        + 'over free text.',
    // RCHFLW-189: os exemplos terminavam na aprovação, e o fluxo gerado também — o pedido aprovado terminava
    // COMPLETED com {"decision":"APPROVED"} como última saída, sem nenhuma resposta ao cliente. Aprovar retoma o
    // fluxo no nó seguinte (DefaultFlowEngine.decide); recusar encerra a execução.
    'An approval is not the end of the flow: approving RESUMES the run at the next node and rejecting stops it. '
        + 'Connect the approval to the step that does what was approved — usually an llm-chat that answers the '
        + 'customer, with {"userMessage":"${<inputNodeId>}"} (approval -> llm-chat, no branch). Without it an approved '
        + 'request never gets an answer: the run ends with {"decision":"APPROVED"} as its last output.',
    'llm-chat userMessage: without it, an llm-chat receives the previous step output as the user message. After a '
        + 'decision, condition or switch that output is the classification JSON (condition and switch pass on what '
        + 'they received), and the LLM answers the JSON instead of the customer. So an llm-chat that answers after a '
        + 'decision/condition/switch must get config {"userMessage":"${<inputNodeId>}"} — the input node output is the '
        + 'message the run received. userMessage is text with ${path} references, same paths as conditions: text '
        + 'outside ${} is sent as is ("Customer: ${<inputNodeId>}"), ${input} is the previous step output, a non-text '
        + 'value is sent as JSON, and a reference with no value fails the step. Use ${<inputNodeId>} alone (never '
        + '${<inputNodeId>.message}): as a single reference it already yields the message both for text typed in the '
        + 'run dialog and for an API caller sending {"message":"..."}.',
    // RCHFLW-151: no systemPrompt e nos textos da aprovação o motor usa o texto cru. Diz QUAIS campos não resolvem,
    // e não "só estes resolvem": o state do decision também resolve (StateTemplate), e a regra o apagava.
    'systemPrompt and the approval texts (approvalTitle, approvalDescription, approvalProposal) never resolve '
        + '${...}: they are sent exactly as written, so a ${...} there reaches the model or the approver as a literal '
        + 'placeholder. References work in the llm-chat userMessage, in condition/switch expressions and in the '
        + 'decision state (e.g. {"ticket":"${<inputNodeId>}"} to classify the original message, not the previous '
        + 'step output). To give an llm-chat the RAG result and the question, put both references in its userMessage '
        + '("Context: ${<ragId>} Question: ${<inputNodeId>}"). To show an earlier result to the approver, leave '
        + 'approvalProposal empty: the approver sees the output of the step right before the approval.',
    'Invalid expressions and decision configs the engine would refuse are refused by addNode/configureNode with the '
        + 'reason: fix them; never leave a node the engine cannot run. To add a node BEFORE an existing one, use addNode '
        + 'with insertBefore.',
]

/**
 * Os provedores de decisão que o servidor registra de fato (ArchflowBeanConfiguration.decisionProviders): o agente
 * escrevia o provider de LLM ("openai") no nó decision, que o motor não acha e escala sempre.
 */
const DECISION_PROVIDER_IDS = ['llm', 'rules', 'http-decisions', 'langchain4j-decisions'] as const

/**
 * O que o copiloto não pode fingir (RCHFLW-152, RCHFLW-153). Pedido "envie por e-mail SMTP e registre no
 * Salesforce", ele montava llm-chats rotulados "Enviar Proposta (E-mail)" e "Registrar Salesforce" e resumia que o
 * fluxo enviava e registrava; a execução terminava COMPLETED com o LLM afirmando ter registrado — nada saiu. Não há
 * executor de e-mail nem de CRM: a lacuna é dita ao usuário, como o nl-to-flow faz com as suas "lacunas". E o id da
 * base de conhecimento vinha inventado ("default", "faq-geral", o nome da base): só um id do catálogo serve.
 */
const CAPABILITY_RULES: string[] = [
    'A node only does what its type does: an llm-chat only generates text, an output only returns the result. When '
        + 'the user asks for an external effect that no node type in the list performs (send an e-mail or SMS, '
        + 'register or update a record in a CRM such as Salesforce, call another system), do NOT build a node that '
        + 'pretends to do it (an llm-chat or output labelled "Send e-mail" or "Register in Salesforce"): leave that '
        + 'step out and tell the user, in your reply, that this integration is not available in archflow. Never '
        + 'say the flow sends, registers or calls anything it does not.',
    'A node type the platform cannot run yet (addNode answers "not yet supported at run time") is a gap too: tell '
        + 'the user that capability is not available; never replace it with another node type that only imitates it.',
    'knowledgeBaseId (vector-search, rag) takes the id of a base from the knowledge bases in the context — never the '
        + 'base name and never an invented id such as "default". If the user did not say which base, or none of the '
        + 'listed bases fits, ask the user which one to use (or to create one in Knowledge) instead of guessing.',
]

/** O id pedido para a base de conhecimento existe? A recusa diz por quê e quais existem (RCHFLW-152). */
async function knowledgeBaseRefusal(nodeType: string, set: Record<string, unknown>): Promise<string | undefined> {
    const wanted = set[KNOWLEDGE_BASE_KEY]
    if (!KNOWLEDGE_NODE_TYPES.has(nodeType) || typeof wanted !== 'string' || !wanted.trim()) return undefined
    let bases: KnowledgeBase[]
    try {
        const list = await knowledgeApi.listBases()
        bases = Array.isArray(list) ? list : []
    } catch {
        // Sem a lista não há como saber se o id existe: gravar seria o mesmo chute que a execução recusa depois.
        return `knowledgeBaseId "${wanted}" not applied: the knowledge bases could not be loaded to check it. Do not `
            + 'guess an id: tell the user and leave knowledgeBaseId out'
    }
    if (bases.some(b => b.id === wanted)) return undefined
    const byName = bases.find(b => b.name.trim().toLowerCase() === wanted.trim().toLowerCase())
    if (byName) {
        return `knowledgeBaseId "${wanted}" not applied: that is the NAME of a knowledge base; its id is "${byName.id}"`
    }
    if (bases.length === 0) {
        return `knowledgeBaseId "${wanted}" not applied: this workspace has no knowledge base. Do not invent one: tell `
            + 'the user to create the base in Knowledge first'
    }
    return `knowledgeBaseId "${wanted}" not applied: it is not a knowledge base of this workspace. The bases are: `
        + `${bases.map(b => `${b.id} ("${b.name}")`).join(', ')} — use the id of the one the user named; if the user `
        + 'did not say which, ask instead of picking one'
}

const findingKey = (f: DecisionFinding) => `${f.problem}:${f.subject}`

/**
 * Por que a config de decision que o agente quer gravar não roda (RCHFLW-116), ou undefined: a regra do Executar do
 * editor (decisionReadiness), mais o provider que não é de decisão. Confere a config RESULTANTE, porque o defeito
 * nasce da combinação (perguntas sem provider = http-decisions sem model). O que já estava errado num nó do usuário
 * ({@code before}) não é recusado: renomear ou mexer noutro campo não pode travar por um problema que o patch não
 * criou. Num nó novo, ou criado pelo copiloto, {@code before} é undefined e tudo conta.
 */
function decisionRefusal(
    nodeType: string, patch: ValidatedConfig, merged: Record<string, unknown>,
    before: Record<string, unknown> | undefined,
): string | undefined {
    if (nodeType !== 'decision' || (Object.keys(patch.set).length === 0 && patch.unset.length === 0)) return undefined
    const problems: string[] = []
    const provider = patch.set.provider
    if (typeof provider === 'string' && !(DECISION_PROVIDER_IDS as readonly string[]).includes(provider)) {
        problems.push(`provider "${provider}" is not a decision provider (a decision node does not take the LLM provider): use "llm" — the `
            + `platform LLM, model optional — or one of ${DECISION_PROVIDER_IDS.join(', ')}`)
    } else if (decisionModelMissing(merged) && !(before && decisionModelMissing(before))) {
        problems.push(`provider ${decisionProviderOf(merged)}${merged.provider === undefined ? ' (the default)' : ''} `
            + 'refuses to run without "model", and every request would go to ESCALATE: set "provider":"llm" (the '
            + 'platform LLM, no model needed) unless the user gave you a decision model id')
    }
    const preexisting = new Set(before ? decisionConfigFindings(before).map(findingKey) : [])
    for (const f of decisionConfigFindings(merged)) {
        if (!preexisting.has(findingKey(f))) problems.push(describeDecisionFindingForAgent(f))
    }
    return problems.length ? `decision config not applied: ${problems.join('; ')}` : undefined
}

/** A recusa do ramo AUTO de um decision que nunca chega a AUTO (provider llm, teto 0,89 < limiar 0,9). */
function unreachableAutoError(sourceId: string, nodeType: string | undefined, branch: string | undefined,
    config: Record<string, unknown> | undefined): string | undefined {
    if (nodeType !== 'decision' || branch !== 'AUTO' || !decisionAutoUnreachable(config)) return undefined
    return `branch "AUTO" of decision ${sourceId} is never followed: its provider llm caps the confidence at 0.89, `
        + 'below thresholds.auto (0.9). Branch on the answer instead (a condition or switch reading '
        + `\${${sourceId}.answers.<question>…} or \${${sourceId}.decision}), or use REVIEW/ESCALATE as a confidence gate`
}

/** O ramo pedido não é do nó de origem: a recusa diz quais são, para o agente escolher na rodada seguinte. */
function branchError(sourceId: string, branch: string, branches: readonly string[]): string {
    return branches.length
        ? `branch "${branch}" is not an output of node ${sourceId}; its branches are: ${branches.join(', ')}`
        : `node ${sourceId} does not branch: connect it without a branch`
}

/**
 * A ligação pedida já existe (RCHFLW-149)? Duas arestas do mesmo par só convivem com ramos distintos
 * (parallelEdges); sem isto o canvas a descartava e o agente ouvia ok. A recusa diz qual aresta ocupa o lugar.
 */
function duplicateError(sourceId: string, targetId: string, branch: string | undefined,
    edges: readonly CanvasEdgeRef[]): string | undefined {
    const asEdges = edges.map(e => ({ source: e.sourceId, target: e.targetId, data: { branch: e.branch } }))
    const taken = conflictingEdge(asEdges, sourceId, targetId, branch)
    if (!taken) return undefined
    const existing = taken.data.branch ? ` (branch "${taken.data.branch}")` : ''
    return `there is already an edge ${sourceId} -> ${targetId}${existing}: to send another branch of ${sourceId} to `
        + `the same node, pass that branch (one edge per branch); otherwise this connection already exists`
}

/**
 * O ramo pedido já leva a OUTRO nó (revisão do RCHFLW-149)? Com arestas paralelas, o "default" do switch podia ir à
 * aprovação E ficar na resposta automática: o motor segue toda aresta ativa (DefaultFlowExecutor.resolveOutgoing), e a
 * decisão que falhou abria a aprovação e respondia ao cliente sozinha — o dano do RCHFLW-155, sob "Fluxo montado".
 * Um ramo leva a um nó; para mudá-lo de destino, a aresta antiga sai primeiro (removeEdge com o ramo).
 */
function branchTakenError(sourceId: string, targetId: string, branch: string | undefined,
    branches: readonly string[] | undefined, edges: readonly CanvasEdgeRef[]): string | undefined {
    if (branch === undefined || !branches?.includes(branch)) return undefined
    const taken = edges.find(e => e.sourceId === sourceId && e.branch === branch && e.targetId !== targetId)
    if (!taken) return undefined
    return `branch "${branch}" of ${sourceId} already goes to ${taken.targetId}: a branch leads to one node (the `
        + `engine would run both). To send it to ${targetId} instead, first call removeEdge with sourceId `
        + `${sourceId}, targetId ${taken.targetId} and branch "${branch}"; to run two nodes on that branch, chain them`
}

const edgeLabel = (sourceId: string, targetId: string, branch: string | undefined) =>
    `${sourceId} → ${targetId}${branch ? ` (branch "${branch}")` : ''}`

/** Os ramos das arestas do par que o removeEdge tiraria (todos, ou só o pedido). */
function branchesBetween(sourceId: string, targetId: string, branch: string | undefined,
    edges: readonly CanvasEdgeRef[]): string[] {
    return edges.filter(e => e.sourceId === sourceId && e.targetId === targetId
        && (branch === undefined || e.branch === branch)).flatMap(e => (e.branch ? [e.branch] : []))
}

/**
 * removeEdge sem ramo num par com vários ramos (revisão do RCHFLW-149). O par passou a guardar um caso por aresta, e
 * o removeEdge(S, Resposta) para tirar o "default" antigo levava junto o media e o baixa — os casos ficavam sem
 * caminho e o fluxo terminava sem resposta, com o resumo dizendo que iam para a Resposta. Recusado, com os ramos, o
 * agente escolhe qual tirar.
 */
function severalBranchesError(sourceId: string, targetId: string, branch: string | undefined,
    edges: readonly CanvasEdgeRef[]): string | undefined {
    if (branch !== undefined) return undefined
    const branches = [...new Set(branchesBetween(sourceId, targetId, undefined, edges))]
    if (branches.length < 2) return undefined
    return `the edges ${sourceId} -> ${targetId} carry the branches ${branches.map(b => `"${b}"`).join(', ')}: `
        + 'pass the branch of the edge to remove (call removeEdge once per branch to remove several)'
}

/** Sem fluxo conhecido (fila sem destino), só se sabe o formato: os passos do canvas que vai abrir são outros. */
const FORMAT_PROBLEMS: ReadonlySet<ExpressionProblem> = new Set([
    'MALFORMED', 'BARE_OPERAND', 'NO_REFERENCE', 'SINGLE_EQUALS', 'MALFORMED_TEMPLATE',
])

/**
 * A config dos nós Entrada, para os campos esperados (ioFields) valerem como raiz — como no Executar e no servidor.
 * O CanvasNodeRef não leva config (é o que volta ao agente); ela vem do canvas aberto ou da fila. Sem isso, o
 * copiloto recusaria a {@code ${ticket.urgente}} que o editor aceita, e o agente, que declarou a chave como a recusa
 * pede, ficaria preso.
 */
function inputNodeConfigs(): Map<string, Record<string, unknown>> {
    const configs = new Map<string, Record<string, unknown>>()
    for (const s of useFlowStore.getState().getCanvasSnapshot().steps) {
        if (s.config) configs.set(s.id, s.config)
    }
    for (const op of queuedAdds()) {
        if (op.config) configs.set(op.id!, { ...(configs.get(op.id!) ?? {}), ...op.config })
    }
    return configs
}

/**
 * Por que a expressão de condition/switch que o agente quer gravar não serve (RCHFLW-116), ou undefined. É a regra
 * do Executar do editor e do servidor (controlExpressions / ControlExpressionRules): o agente montava
 * `ticket.urgente == true`, o toast dizia "Configured" e o pedido urgente seguia o ramo errado, em silêncio.
 * Recusar com a forma certa e os ids válidos deixa o agente corrigir na rodada seguinte. Só a chave da expressão
 * presente no patch é conferida — renomear um nó não pode ser recusado por uma expressão que o patch não toca.
 *
 * @param nodes os passos que a expressão pode citar; {@code refsKnown} false = só o formato
 */
function expressionRefusal(
    nodeType: string, set: Record<string, unknown>, nodes: CanvasNodeRef[], refsKnown: boolean,
): string | undefined {
    // A "Mensagem do usuário" do llm-chat (RCHFLW-120) passa pelas mesmas regras de caminho.
    const field: string | undefined = CONTROL_EXPRESSION_FIELD[nodeType] as string | undefined
        ?? (typeof set[USER_MESSAGE_FIELD] === 'string' ? USER_MESSAGE_FIELD : undefined)
    if (!field || typeof set[field] !== 'string') return undefined
    const configs = inputNodeConfigs()
    const steps = nodes.filter(n => !isAnnotationType(n.nodeType))
        .map(n => ({ id: n.id, componentId: n.nodeType, config: n.nodeType === 'input' ? configs.get(n.id) : undefined }))
    const refs = flowRefsOf(steps)
    const findings = (field === USER_MESSAGE_FIELD
        ? userMessageFindings({ id: '', componentId: nodeType, config: { [field]: set[field] } }, refs)
        : controlExpressionFindings(nodeType, { [field]: set[field] }, refs))
        .filter(f => refsKnown || FORMAT_PROBLEMS.has(f.problem))
    if (findings.length === 0) return undefined
    return `${field} not applied: ${findings.map(describeFindingForAgent).join('; ')}`
}

/**
 * Makes the global copilot OPERATE the app (ADR-0003): exposes the current route
 * and the user's workflows (useAgentContext) and registers app-wide actions
 * (useFrontendTool) the agent can call — navigate between pages and run a
 * workflow. Mounted once inside the app-level CopilotKitProvider so the sidebar
 * (and these tools) persist across navigation.
 */
export default function CopilotAppOperator() {
    const navigate = useNavigate()
    const location = useLocation()
    const { t } = useTranslation()
    // Lote cujo createFlow falhou: o addNode/connectNodes do mesmo lote não podem cair no canvas que está aberto.
    const failedCreateBatchRef = useRef<string | undefined>(undefined)
    // Ids dos nós que o próprio copiloto criou (addNode, no canvas ou na fila). Só esses ele remove sem perguntar:
    // um nó que já estava no fluxo é do usuário, e o removeNode pede confirmação (confirmCopilotNodeRemoval).
    const createdByCopilotRef = useRef(new Set<string>())

    /**
     * Guarda comum das ferramentas de edição; lança para recusar. Um erro de handler não pede a rodada seguinte
     * (executeSpecificTool só devolve followUp sem erro), e o texto dele volta ao agente como resultado.
     */
    const guardEdit = (ctx: ToolContext | undefined, tool: string) => {
        // A geração do "Gerar com IA" só monta o fluxo aberto (QA8 CP-04): se o usuário saiu do editor (descartou o
        // fluxo gerado), o resto do lote ia para a fila e caía no PRÓXIMO fluxo que ele abrisse.
        if (tool !== 'createFlow' && ctx?.agent?.agentId === COPILOT_GENERATE_AGENT_ID
            && !useFlowStore.getState().canvasApi) {
            throw new Error(`${tool} not applied: the user left the editor and the generated flow was closed. Stop`)
        }
        const batch = batchOf(ctx)
        if (batch && batch === failedCreateBatchRef.current) {
            // O createFlow que abriria o fluxo novo falhou: sem awaitCanvasFor, estes nós iriam para o fluxo que
            // está aberto (ou para a fila sem destino, que o próximo fluxo aberto drenaria) e, com followUp, o
            // agente seguiria ligando-os ali. Recusar todos faz o lote terminar sem rodada seguinte.
            throw new Error(`${tool} not applied: createFlow failed in this same batch`)
        }
    }

    /**
     * Papel sem edição (QA8 CP-11): o editor abre somente leitura, sem canvas editável; os nós iam para a fila, o toast
     * pedia para "abrir um fluxo" com um aberto, e o chat dizia "Adicionei o nó". Devolvida (não lançada), para o
     * modelo ter a rodada seguinte e dizer ao usuário por quê.
     */
    const readOnlyRefusal = (tool: string): ToolRefusal | undefined => (canEditRef.current ? undefined : {
        ok: false,
        error: `${tool} not applied: the user's role cannot create or edit flows (read-only). Tell the user that, `
            + 'and never say anything was added, connected or changed',
    })

    /** Toast vermelho e a recusa que volta ao agente (ver ToolRefusal). */
    const refuse = (tool: string, error: string, extra: Omit<ToolRefusal, 'ok' | 'error'> = {}): ToolRefusal => {
        notifications.show({ color: 'red', message: t('copilot.toasts.toolFailed', { tool, error: firstSentence(error) }) })
        return { ok: false, error, ...extra }
    }
    // Sem sessão (testes, tela de login) não há papel a conferir: o servidor recusa de qualquer jeito.
    const can = usePermissions()
    const logged = !!useAuthStore((s) => s.token)
    const canEditRef = useRef(true)
    canEditRef.current = !logged || can('workflow:update')
    const canCreate = !logged || can('workflow:create')
    // A rota atual para o navigateTo conferir depois de navegar (o handler é de um render anterior).
    const pathRef = useRef(location.pathname)
    pathRef.current = location.pathname
    // Shared workflow list (deduped fetch in the store) instead of a private
    // GET /workflows on every route change.
    const storeWorkflows = useWorkflowStore((s) => s.workflows)
    const workflowsStatus = useWorkflowStore((s) => s.workflowsStatus)
    const fetchWorkflows = useWorkflowStore((s) => s.fetchWorkflows)
    const workflows = useMemo(() => workflowRefs(storeWorkflows), [storeWorkflows])
    // A lista para o runWorkflow, como o path e o canEdit acima: o useFrontendTool v2 registra o handler uma vez só (o
    // efeito do hook não depende dele), e o fechamento via a lista da 1ª renderização — vazia, carregando. Com ela,
    // "wf-demo-001" ia à API e voltava "HTTP 404" e o aviso de entrada mostrava o id no lugar do nome (RCHFLW-284,
    // RCHFLW-295). O "sem passos" não se decide por ela: o Salvar deste editor atualiza o stepCount (RCHFLW-307), mas o
    // de outra aba ou pessoa não. O estado da lista (carregando, falhou) o handler lê do store, quando relê.
    const workflowsRef = useRef({ list: workflows })
    workflowsRef.current = { list: workflows }
    // Live mirror of the editor canvas (store is kept in sync from React Flow).
    const canvasNodes = useFlowStore((s) => s.nodes)
    const canvasEdges = useFlowStore((s) => s.edges)
    // Fixo (a tabela é estática): calculado uma vez, e não a cada render do operador.
    const configKeys = useMemo(() => configKeysSummary(), [])

    useEffect(() => {
        fetchWorkflows().catch(() => { /* unauthenticated / empty */ })
    }, [fetchWorkflows])

    // As bases de conhecimento, para o agente escolher um id que existe (RCHFLW-152). Só no editor, onde há nó de
    // busca para configurar; o addNode/configureNode conferem de novo, com a lista do momento.
    const [knowledgeBases, setKnowledgeBases] = useState<KnowledgeBase[] | null>(null)
    const inEditor = location.pathname.startsWith('/editor')
    useEffect(() => {
        if (!inEditor) return
        let alive = true
        Promise.resolve()
            .then(() => knowledgeApi.listBases())
            .then(list => { if (alive) setKnowledgeBases(Array.isArray(list) ? list : []) })
            .catch(() => { if (alive) setKnowledgeBases(null) })
        return () => { alive = false }
    }, [inEditor])

    useAgentContext({ description: 'Current route (where the user is)', value: location.pathname })
    useAgentContext({
        description: 'Pages you can open with navigateTo: page key -> its name in the menu. Match what the user says '
            + 'to the menu name; when nothing matches, call navigateTo anyway with the closest key and the app '
            + 'answers whether it exists. Never list page names other than these menu names',
        value: PAGE_MENU_NAMES,
    })
    // RCHFLW-221, opção (B) decidida em 30/11: o chat não lê o conteúdo de uma base (nenhum trecho vai ao modelo);
    // orienta onde o usuário vê. Buscar e trazer trechos ao chat (opção A) é governança e fica para o Edson.
    useAgentContext({
        description: 'Knowledge base content (how to answer questions about what a knowledge base says)',
        value: 'You cannot read the documents of a knowledge base. When asked what a base or document says, say '
            + 'that YOU cannot read it (first person) and tell the user where to see it, using the menu names of '
            + 'the user\'s language — in Portuguese: menu "Conhecimento" (navigateTo "knowledge") → pick the base → '
            + 'the eye icon "Ver conteúdo" on a document shows its indexed text, and the "Buscar" tab searches it. '
            + 'Never announce a search you do not perform.',
    })
    // O total vem pronto (RCHFLW-208): com 352 fluxos o modelo contava a lista e afirmava 256. Só com a lista
    // carregada — vazia por carregamento ou falha não é "0 fluxos" —, como as bases de conhecimento abaixo.
    // QA8 CP-01: com a lista carregando, o modelo ignorava o "not loaded" do valor e inventava 0, 1, 2, 3 fluxos. A
    // regra vai também na descrição, que é o que ele lê como título do bloco (fixa: a chave do contexto é ela).
    useAgentContext({
        description: "The user's workflows: `total` is how many there are (answer \"how many\" with it, never by "
            + 'counting the list) and `workflows` lists each id, name and stepCount. When the value is "not loaded" '
            + 'you do NOT know how many there are: say the list is still loading and to ask again in a moment — '
            + 'never state a number, not even 0',
        value: workflowsStatus === 'loaded'
            ? { total: workflows.length, workflows }
            : 'not loaded: do not state how many workflows there are nor that a workflow does not exist',
    })
    useAgentContext({
        description: 'Node types you can add to the canvas with addNode (nodeType)',
        value: [...COPILOT_NODE_TYPES],
    })
    useAgentContext({
        description: 'Config keys (key:type) you can set per node type, with addNode `config` or configureNode. '
            + 'json keys must follow the shape shown next to them. '
            + 'provider/model are plain ids (e.g. openai / gpt-4o-mini); omit them to inherit the flow default. '
            + 'On a decision node, provider is a DECISION provider (llm, rules, http-decisions), not the LLM provider: '
            + 'see the branching rules',
        value: configKeys,
    })
    useAgentContext({
        description: 'Nodes currently on the editor canvas (id, label, nodeType, config) — use these ids with '
            + `connectNodes, configureNode and removeNode. Credentials in the config are shown as ${REDACTED}: `
            + 'leave those keys out of configureNode to keep them',
        value: canvasNodes.map((n) => ({
            id: n.id, label: n.data?.label, nodeType: n.data?.nodeType,
            // A config veio do painel/JSON do fluxo: é dado serializável, só o tipo do FlowNodeData é aberto.
            config: visibleConfig(String(n.data?.nodeType ?? ''), n.data?.config) as JsonSerializable,
        })),
    })
    useAgentContext({
        description: 'How to classify and branch a flow (decision answers, condition/switch expressions, decision routes, '
            + 'the llm-chat userMessage after a branch)',
        value: EXPRESSION_RULES,
    })
    useAgentContext({
        description: 'What the nodes cannot do — never fake an integration or invent an id',
        value: CAPABILITY_RULES,
    })
    useAgentContext({
        description: 'Knowledge bases of this workspace (id and name) — knowledgeBaseId takes the id; with none that '
            + 'fits, ask the user',
        value: knowledgeBases === null
            ? 'not loaded: ask the user which knowledge base to use'
            : knowledgeBases.map(b => ({ id: b.id, name: b.name })),
    })
    useAgentContext({
        description: 'Edges currently on the editor canvas (sourceId -> targetId, and the branch) — use them with '
            + 'removeEdge',
        value: canvasEdges.map((e) => {
            const branch = (e.data as { branch?: string } | undefined)?.branch
            return { sourceId: e.source, targetId: e.target, ...(branch ? { branch } : {}) }
        }),
    })

    useFrontendTool({
        name: 'navigateTo',
        description: 'Open a page in the app. The `page` must be one of: ' + Object.keys(ROUTES).join(', ') + '.'
            + ' Opening a page does NOT answer a question about its content: never announce an action you do '
            + 'not perform in this same turn, and if you cannot see what the user asks about, say so in your '
            + 'reply (RCHFLW-221).',
        parameters: z.object({ page: z.string().describe('the page key to open') }),
        handler: async ({ page }: NavigateToParams) => {
            const path = ROUTES[page] ?? (page.startsWith('/') && Object.values(ROUTES).includes(page) ? page : undefined)
            if (!path) {
                notifications.show({ color: 'red', message: t('copilot.tools.unknownPage', { page }) })
                return { ok: false, error: `unknown page: ${page}. The pages are: ${Object.keys(ROUTES).join(', ')}` }
            }
            navigate(path)
            // A troca pode ser segurada pelo aviso de alterações não salvas do editor (QA8 CP-07): o chat dizia "abri a
            // página" com o usuário ainda no editor. Só conta como aberta se a rota mudou.
            await new Promise(r => setTimeout(r, 150))
            const now = pathRef.current
            if (now !== path && !(path === '/editor' && now.startsWith('/editor'))) {
                return {
                    ok: false,
                    error: 'not opened yet: the editor has unsaved changes and the user was asked to save or discard '
                        + 'them. Do not say the page was opened',
                }
            }
            // Depois da conferência: com o aviso de não salvo segurando a troca, o toast "Abrindo…" saía assim mesmo
            // (RCHFLW-284). O nome é o do menu, no idioma da interface (RCHFLW-275, RCHFLW-300).
            notifications.show({ message: t('copilot.tools.opening', { page: pageMenuLabel(page, t) }) })
            return { ok: true, opened: page }
        },
        render: NavigationInChat,
    })

    useFrontendTool({
        name: 'runWorkflow',
        // RCHFLW-307: a regra vai aqui, e não no contexto — o contexto chega ao modelo cercado como dado
        // (AgUiAgentController), e a lista dele é a da última leitura. O modelo dizia "não encontrado" sem chamar a
        // ferramenta, ou rodava outro fluxo de nome parecido e o apresentava com o nome pedido. Só para pedido de
        // execução (revisão do RCHFLW-307, achado 10): "quando o usuário nomear um fluxo" valia para uma pergunta
        // ("tenho um fluxo Cobrança?"), e a única ferramenta que relê a lista é esta, que executa — perguntar rodava o
        // fluxo criado há instantes.
        description: 'Execute a workflow, then open that execution. Only for a request to RUN a flow. '
            + 'Pass the workflow id from the context, exactly as listed (with the "wf-" prefix). The list in the '
            + 'context is from its last read and can miss a flow created since then (in another tab, by someone else, '
            + 'through the API): when the user asks to run a flow that has no exact match in the list, call this tool '
            + 'anyway with the name exactly as the user said it — the tool re-reads the list — and never answer that '
            + 'it does not exist without calling it. A question that does not ask to run a flow (does flow X exist? '
            + 'what does it do? how many steps does it have?) is answered from the list and never with this tool: '
            + 'when the flow is not in the list, say it is not in the list read a moment ago and that a flow created '
            + 'moments ago may be missing from it — not that it does not exist. '
            + 'Never run a flow with a different name in its place: a similar name is '
            + 'another flow. The result carries workflowId and workflowName, the flow the tool actually resolved: '
            + 'refer to the flow by that name in your reply. Call it once per '
            + 'request, every time the user asks — even to run the same flow again — and only say a flow ran when '
            + 'this tool returned ok:true with an executionId in THIS turn. '
            + 'The run is checked first, like the Run button of the workflow list: a flow with a problem (a node '
            + 'that cannot run, a required field left empty, an invalid condition, a loop...) is refused with the '
            + 'reason — tell the user what to fix, do not retry. A flow that reads the run input (it has an input '
            + 'node or uses ${input}) needs `input`: if the user did not say what to send, ask them, then call '
            + 'again with `input`. Never invent the input. `input` is the text the user gave, or a JSON object '
            + '(each key becomes a variable); pass an empty string only when the user explicitly wants to run '
            + 'without input.',
        parameters: z.object({
            workflowId: z.string().describe('the id of the workflow to run (from the context list), or its name '
                + 'exactly as the user said it when it is not in the list'),
            input: z.string().optional().describe('the run input the user gave: free text, or a JSON object'),
        }),
        handler: async ({ workflowId: ref, input }: RunWorkflowParams, ctx?: ToolContext) => {
            // O modelo mandava o id sem o "wf-" (3 de 4 conversas): 404 cru com o fluxo existindo (QA8 CP-08).
            let found = resolveWorkflowRef(ref, workflowsRef.current.list)
            if (!found) {
                // A lista é a da última leitura: um fluxo criado depois dela (outra aba, outra pessoa) não está
                // nela, e a recusa dizia que não existe um fluxo que roda (revisão do RCHFLW-284). Relê antes de
                // recusar; a ref só muda no próximo render, então a lista relida vem direto do store. Em todo estado
                // da lista (revisão do RCHFLW-307, achado 7): com ela "failed" (o GET do F5 falhou) o nome ia à API
                // como id e voltava "Not Found". Carregando, espera essa leitura em vez de pedir outra. De fundo
                // (achado 9): com a lista carregada, a releitura não liga o carregando nem apaga o erro da tela
                // aberta. Sem lista carregada ("failed"/"idle") ela é uma leitura comum no store, como o Atualizar.
                const store = useWorkflowStore.getState()
                // O tenant de quando o pedido foi feito (revisão do retrabalho do RCHFLW-307): trocado no meio (sair da
                // personificação, logout e outro login), a lista do store é a do outro tenant, e o nome resolvido nela
                // executava o fluxo homônimo de lá.
                const generation = workflowsTenantGeneration()
                // Com prazo (RUN_LIST_REREAD_TIMEOUT_MS): estourado, conta como lista não lida.
                let deadline: ReturnType<typeof setTimeout> | undefined
                const listRead = await Promise.race([
                    store.fetchWorkflows(store.workflowsStatus === 'loading'
                        ? { background: true }
                        : { force: true, background: true }),
                    new Promise<false>((resolve) => {
                        deadline = setTimeout(() => resolve(false), RUN_LIST_REREAD_TIMEOUT_MS)
                    }),
                ]).finally(() => clearTimeout(deadline))
                const sameTenant = generation === workflowsTenantGeneration()
                found = sameTenant ? resolveWorkflowRef(ref, workflowRefs(useWorkflowStore.getState().workflows))
                    : undefined
                if (!found && (!listRead || !sameTenant)) {
                    // Sem a lista relida não se sabe (achado 8): a recusa afirmava "não há fluxo X, mesmo relendo a
                    // lista" com a releitura falhando. Sem lista nada distingue um id de um nome ("01599cb5" é id),
                    // e o pedido não vai à API como id.
                    notifications.show({ color: 'red', title: t('copilot.tools.runFailed'),
                        message: t('copilot.tools.runListUnavailable', { workflowId: ref }) })
                    return {
                        ok: false,
                        error: `the workflow list could not be read, so "${ref}" was not looked up: do not say that `
                            + 'it does not exist. Tell the user the list could not be loaded and to ask again in a '
                            + 'moment',
                    }
                }
                if (!found) {
                    notifications.show({ color: 'red', title: t('copilot.tools.runFailed'),
                        message: t('copilot.tools.runUnknown', { workflowId: ref }) })
                    // Sem "use an id from the context" (RCHFLW-307): era o que levava o modelo a escolher na lista um
                    // fluxo de nome parecido e rodá-lo como se fosse o pedido.
                    return {
                        ok: false,
                        error: `there is no workflow "${ref}": no id or name matches it, even after re-reading the `
                            + 'list. Tell the user; do not run a workflow with a similar name in its place unless the '
                            + 'user picks it',
                    }
                }
            }
            const workflowId = found.id
            // O fluxo que a ferramenta resolveu, em todo resultado (RCHFLW-307): só o executionId voltava, e o modelo o
            // atribuía ao nome que o usuário pediu. Sempre da lista: sem achá-lo nela, a ferramenta recusa antes.
            const resolved = { workflowId, workflowName: found.name }
            // RCHFLW-243: a mesma checagem do Rodar da lista, sobre o documento que o /execute roda. Sem ela o Copilot
            // criava a execução que terminava FAILED. Sem conseguir ler o documento, segue: o servidor recusa o mesmo.
            const check = await productionRunCheck(workflowId)
            // Fluxo sem passos: o servidor aceitava e a execução falhava na validação, sob o toast verde. Decide
            // pelo documento, não pelo stepCount da lista: o Salvar de outra aba ou pessoa não o atualiza, e o fluxo
            // criado pelo chat (0 passos), montado e salvo era recusado como vazio (revisão do RCHFLW-284; o Salvar
            // deste editor passou a atualizá-lo no RCHFLW-307). Com versão publicada, segue
            // para a "Execução impedida", que aponta a versão: "monte no editor" não resolveria.
            if (check?.blockers.empty && check.target.kind !== 'published') {
                notifications.show({ color: 'orange', title: t('copilot.tools.runFailed'),
                    message: t('copilot.tools.runEmpty', { name: found.name }) })
                return {
                    ok: false, ...resolved, error: `workflow ${workflowId} has no steps: it cannot run. Tell the user`,
                }
            }
            if (check && hasRunBlockers(check.blockers)) {
                notifications.show({
                    id: RUN_BLOCKED_NOTIFICATION_ID,
                    color: 'red',
                    title: t('editor.notif.runBlocked'),
                    message: productionRunBlockedMessage(t, check.target, check.blockers),
                    styles: LONG_NOTIFICATION_STYLES,
                    // Fecha sozinho (mais devagar, a mensagem é longa): o Copilot está em toda página, e o aviso não
                    // pode ficar sobre as outras telas (RCHFLW-214). O motivo também volta ao chat.
                    autoClose: 15000,
                })
                return {
                    ok: false,
                    ...resolved,
                    // O motivo em inglês para o modelo, como as demais recusas.
                    error: 'run blocked: '
                        + productionRunBlockedMessage(i18next.getFixedT('en'), check.target, check.blockers)
                        + ' Tell the user what to fix; do not run it again until they fix it',
                }
            }
            // A entrada que o modal do Rodar pede: o Copilot rodava com {} e o fluxo que lê ${input} recebia "".
            if (input === undefined && check && readsRunInput(check.data.steps,
                check.data.connections.map(c => c.condition ?? '').filter(c => c !== ''))) {
                // É uma pergunta ao usuário, não uma falha: o título "Falha ao executar" contradizia o chat
                // (RCHFLW-295).
                notifications.show({ color: 'orange', title: t('copilot.tools.runNeedsInputTitle'),
                    message: t('copilot.tools.runNeedsInput', { name: found.name }) })
                return {
                    ok: false,
                    ...resolved,
                    error: `workflow ${workflowId} reads the run input and no input was given. Ask the user what `
                        + 'to send, then call runWorkflow again with `input`. Do not invent it',
                }
            }
            // O Parar do chat durante as leituras acima (revisão do retrabalho do RCHFLW-307): o handler seguia e
            // executava o fluxo depois de o usuário parar o agente.
            if (ctx?.signal?.aborted) {
                return {
                    ok: false, ...resolved,
                    error: 'the user stopped the agent before the run started: the workflow was not run',
                }
            }
            try {
                // O corpo do Rodar da lista (toExecuteBody): texto → {input}, objeto JSON → variáveis, vazio → {}
                const res = await api.post<{ executionId: string; status: string }>(
                    `/workflows/${encodeURIComponent(workflowId)}/execute`, toExecuteBody(input ?? '') ?? {})
                notifications.show({
                    color: 'teal',
                    title: t('copilot.tools.runStarted'),
                    message: `${workflowId} → ${res.executionId}`,
                })
                // O detalhe da execução iniciada, como o Rodar da lista — não a lista de execuções.
                navigate(`/executions/${encodeURIComponent(res.executionId)}`)
                return { ok: true, ...resolved, executionId: res.executionId, status: res.status }
            } catch (e) {
                const message = e instanceof Error ? e.message : String(e)
                notifications.show({ color: 'red', title: t('copilot.tools.runFailed'),
                    message: mensagemTraduzida(e, t, message) })
                return { ok: false, ...resolved, error: message }
            }
        },
        render: RunInChat,
    })

    useFrontendTool({
        name: 'showStatus',
        description: 'Show a short status/notification message to the user (it also appears in the chat).'
            + ' A status is not an answer: never use it to announce a search or an action that no tool performs '
            + 'in this same turn (e.g. "searching the knowledge base…"); if you cannot do it, say so (RCHFLW-221).',
        parameters: z.object({ message: z.string().describe('the message to show') }),
        followUp: false,
        handler: async ({ message }: ShowStatusParams) => {
            notifications.show({ message: String(message) })
        },
        render: StatusInChat,
    })

    // RCHFLW-153: a lacuna (integração que nenhum tipo de nó faz) é registrada aqui, e a ponte a lista no aviso do fim
    // da geração. A regra está na descrição da ferramenta e no pedido do usuário, porque o contexto e os resultados das
    // ferramentas chegam ao modelo cercados como dado (AgUiAgentController). Só no agente do "Gerar com IA": o chat
    // lateral não tem aviso no fim que mostre a lacuna. Com followUp (o padrão): com followUp:false, um lote só com
    // reportGap encerraria o laço sem texto nenhum — o problema do showStatus.
    useFrontendTool({
        name: REPORT_GAP_TOOL,
        agentId: COPILOT_GENERATE_AGENT_ID,
        description: 'Report a step of the goal that this flow does NOT do because no available node type performs '
            + 'it (send an e-mail or SMS, register or update a record in a CRM such as Salesforce, call another '
            + 'system). Call it once per missing integration INSTEAD of adding a node that imitates it; the user is '
            + 'shown every reported step when the generation ends. Then continue and reply with the summary.',
        parameters: z.object({
            capability: z.string()
                .describe('the left-out step in the user\'s words, e.g. "enviar a proposta por e-mail SMTP"'),
        }),
        handler: async ({ capability }: ReportGapParams): Promise<ReportGapResult> => {
            const trimmed = typeof capability === 'string' ? capability.trim() : ''
            if (!trimmed) return refuse('Report gap', 'capability is empty')
            return { ok: true, capability: trimmed }
        },
    })

    // ── Canvas editing ──
    // As ferramentas de edição têm followUp (o padrão do CopilotKit): depois do lote o agente roda de novo e
    // lê o que cada uma devolveu. Com followUp:false o agente parava no primeiro lote — os nós saíam soltos,
    // porque o connectNodes precisa dos ids que só o resultado do addNode traz (RCHFLW-76).
    useFrontendTool({
        name: 'createFlow',
        description: 'Create a new, empty workflow and open it in the editor (mounts the canvas). '
            + 'Call this before addNode when no flow is open. Returns {workflowId, name}.',
        parameters: z.object({ name: z.string().optional().describe('optional name for the flow') }),
        handler: async ({ name }: CreateFlowParams, ctx?: ToolContext): Promise<CreateFlowResult> => {
            // Sem permissão de criar (QA8 CP-11): a recusa 403 aparecia crua, em inglês, e o chat ficava sem resposta.
            if (!canCreate) {
                return {
                    ok: false,
                    error: "createFlow not applied: the user's role cannot create flows. Tell the user, in their "
                        + 'language, that their role does not allow creating flows',
                }
            }
            guardEdit(ctx, 'createFlow')
            // O "Gerar com IA" é disparado do editor de UM fluxo e monta aquele fluxo. Criar outro ali deixava o
            // fluxo que o usuário abriu vazio e levava tudo para um novo (RCHFLW-95). Recusar devolve o motivo ao
            // modelo, que segue adicionando os nós no canvas aberto — DEVOLVIDO, não lançado (RCHFLW-150): o erro de
            // um handler não pede a rodada seguinte, e o modelo, cuja 1ª chamada costuma ser o createFlow num canvas
            // vazio, parava ali sem ver a recusa; o canvas ficava vazio sob o toast "Fluxo montado".
            if (ctx?.agent?.agentId === COPILOT_GENERATE_AGENT_ID) {
                return {
                    ok: false,
                    error: 'createFlow not applied: "Gerar com IA" builds the flow that is open in the editor. '
                        + 'Add the nodes to the current canvas with addNode.',
                }
            }
            try {
                const wf = await workflowApi.create({
                    metadata: { name: name || 'New flow', description: '', version: '1.0.0', category: '', tags: [] },
                    steps: [],
                    configuration: {},
                })
                notifications.show({ color: 'teal', message: t('copilot.toasts.created', { name: wf.metadata?.name ?? wf.id }) })
                // A lista do contexto (e o total) passa a ter o fluxo novo (RCHFLW-208).
                useWorkflowStore.getState().fetchWorkflows({ force: true }).catch(() => { /* a lista segue a anterior */ })
                // Com outro fluxo aberto, o canvas dele segue montado (e registrado) até o editor trocar de
                // rota: os addNode que o agente chama logo depois iriam para o fluxo ERRADO e sumiriam na
                // troca. Sem a API, eles entram na fila marcados para este fluxo, e só o canvas dele os
                // aplica — se ele não carregar, não aparecem no próximo fluxo que o usuário abrir.
                useFlowStore.getState().awaitCanvasFor(wf.id)
                navigate(`/editor/${wf.id}`)
                return { workflowId: wf.id, name: wf.metadata?.name ?? name ?? wf.id }
            } catch (e) {
                notifications.show({ color: 'red', message: t('copilot.toasts.createFailed',
                    { error: mensagemTraduzida(e, t, String(e)) }) })
                // Relançar sozinho não encerra o laço: o CopilotKit pede a rodada seguinte se QUALQUER
                // ferramenta do lote der certo com followUp, e o modelo costuma mandar createFlow + addNode no
                // mesmo lote. Por isso o lote é marcado, e o guardEdit recusa o addNode/connectNodes dele — sem
                // isso eles cairiam no fluxo que já está aberto e o agente seguiria ligando-os ali.
                failedCreateBatchRef.current = batchOf(ctx)
                throw e
            }
        },
    })

    useFrontendTool({
        name: 'addNode',
        description: 'Add a node to the workflow editor canvas. nodeType is one of the available node types. '
            + 'Returns {ok, id, nodeType, label}: the id is assigned by the canvas and is the ONLY valid way to '
            + 'refer to this node in connectNodes/configureNode/removeNode — never invent node ids. To build a '
            + 'flow, add the nodes first, then connect them using the returned ids. Optional `config` sets the '
            + 'node configuration right away (a JSON object using only the config keys listed for that node '
            + 'type). If no flow is open the node is queued and applied as soon as a flow is opened/created '
            + '(so you can call createFlow then addNode); the returned id stays valid. '
            + 'Optional `insertBefore` (an existing node id): the new node goes right BEFORE that node — every edge '
            + 'that reached it now reaches the new node, and the new node is connected to it. Use it for "add X '
            + 'before Y" instead of connecting by hand (do not call connectNodes for those edges). '
            + 'Returns {ok:false, error} for an unknown node type, config key or an invalid condition/switch '
            + 'expression: fix it and retry.',
        parameters: z.object({
            nodeType: z.string().describe('the node type to add, e.g. input, llm-chat, condition, output'),
            label: z.string().optional().describe('optional label for the node'),
            config: z.union([z.string(), z.record(z.string(), z.unknown())]).optional()
                .describe('optional JSON object with the node config, e.g. {"systemPrompt":"..."}'),
            insertBefore: z.string().optional()
                .describe('optional id of an existing node: insert the new node between its predecessors and it'),
        }),
        handler: async ({ nodeType, label, config, insertBefore }: AddNodeParams, ctx?: ToolContext)
            : Promise<AddNodeResult> => {
            const semEdicao = readOnlyRefusal('addNode')
            if (semEdicao) return semEdicao
            guardEdit(ctx, 'addNode')
            // Um tipo fora da paleta virava, calado, um nó da categoria 'tool' (toast "Added") que o motor
            // não sabe executar: o fluxo parecia pronto e falhava com "component not found".
            if (!COPILOT_NODE_TYPES.includes(nodeType)) {
                // Tipo da paleta sem execução (RCHFLW-11): o motor recusaria o fluxo. Diz isso, em vez de
                // "desconhecido", para o agente trocar por um tipo que roda.
                // RCHFLW-153: o motivo sozinho, com a lista de tipos, soava como "troque de tipo", e o modelo trocava a
                // integração que não existe por um llm-chat que a imita. A recusa diz o que fazer com a lacuna.
                const gap = ' If the user asked for an effect that none of nodeTypes performs (e-mail, CRM, another '
                    + 'system), do not imitate it with llm-chat or output: leave the step out and tell the user this '
                    + 'integration is not available.'
                const reason = NOT_EXECUTABLE_NODE_TYPES.has(nodeType)
                    ? `node type "${nodeType}" is not yet supported at run time: that capability is not available.`
                        + gap
                    : `unknown node type "${nodeType}".${gap}`
                return refuse('Add node', reason, { nodeTypes: COPILOT_NODE_TYPES })
            }
            const parsed = parseConfigArg(config)
            if (!parsed.ok) return refuse('Add node', parsed.error)
            let initial: Record<string, unknown> | undefined
            if (parsed.value) {
                const checked = validateNodeConfig(nodeType, parsed.value)
                if (!checked.ok) return refuse('Add node', checked.error, { allowedKeys: checked.allowedKeys })
                initial = Object.keys(checked.config.set).length ? checked.config.set : undefined
                // Nó novo: tudo o que a config cria conta (sem `before`).
                const badDecision = decisionRefusal(nodeType, checked.config, checked.config.set, undefined)
                if (badDecision) return refuse('Add node', badDecision)
                const badBase = await knowledgeBaseRefusal(nodeType, checked.config.set)
                if (badBase) return refuse('Add node', badBase)
            }
            const canvas = useFlowStore.getState().canvasApi
            const known = canvas ? canvas.listNodes() : queuedNodeRefs()
            const badExpression = initial && expressionRefusal(nodeType, initial, known,
                !!canvas || !!useFlowStore.getState().pendingCanvasTarget)
            if (badExpression) return refuse('Add node', badExpression, { nodes: known })
            if (insertBefore !== undefined) {
                // Inserir religa as arestas que já estão no canvas; na fila não há arestas a religar com certeza.
                if (!canvas) return refuse('Add node', 'insertBefore needs the flow open in the editor')
                const target = known.find(n => n.id === insertBefore)
                if (!target || isAnnotationType(target.nodeType)) {
                    return refuse('Add node', `insertBefore: unknown node id ${insertBefore}`, { nodes: known })
                }
            }
            if (canvas) {
                const id = canvas.addNode({ nodeType, label, placement: 'free', ...(initial ? { config: initial } : {}) })
                createdByCopilotRef.current.add(id)
                if (insertBefore !== undefined) {
                    const rewiredEdges = canvas.insertBefore(id, insertBefore) ?? 0
                    notifications.show({ color: 'teal', message: t('copilot.toasts.addedBefore', { nodeType, id, before: insertBefore }) })
                    return {
                        ok: true, id, nodeType, label: label ?? nodeType, queued: false,
                        insertedBefore: insertBefore, rewiredEdges,
                    }
                }
                notifications.show({ color: 'teal', message: t('copilot.toasts.added', { nodeType, id }) })
                return { ok: true, id, nodeType, label: label ?? nodeType, queued: false }
            }
            // O id é escolhido já na fila (e não na drenagem): é por ele que um connectNodes enfileirado
            // em seguida cita este nó, e sem ele todos os nós da fila saíam com o mesmo node-<ms>.
            const id = newNodeId()
            createdByCopilotRef.current.add(id)
            useFlowStore.getState().enqueueCanvasOp({
                kind: 'add', id, nodeType, label, ...(initial ? { config: initial } : {}),
            })
            notifications.show({
                color: 'blue',
                message: t('copilot.toasts.queuedNode', { nodeType, id }),
            })
            return { ok: true, id, nodeType, label: label ?? nodeType, queued: true }
        },
    })

    useFrontendTool({
        name: 'connectNodes',
        description: 'Connect two nodes on the editor canvas with an edge (source -> target). '
            + 'Use the ids returned by addNode (or the ids of the nodes already on the canvas, from the '
            + 'context). Annotations (sticky-note, group-frame, section-divider) cannot be connected. '
            + 'Optional `branch` picks which output of a branching source the edge follows: "true"/"false" for '
            + 'condition, one of the cases or "default" for switch, AUTO/REVIEW/ESCALATE for decision (a decision '
            + 'edge without branch always runs; its branches are the confidence route, not the answer — branch on the '
            + 'answer with a condition/switch after it). '
            + 'Returns {ok: true} or {ok: false, error, nodes}: on failure, retry with an id from `nodes`.',
        parameters: z.object({
            sourceId: z.string().describe('id of the source node, as returned by addNode'),
            targetId: z.string().describe('id of the target node, as returned by addNode'),
            branch: z.string().optional()
                .describe('optional branch of the source node: true/false, a switch case, AUTO/REVIEW/ESCALATE'),
        }),
        handler: async ({ sourceId, targetId, branch: rawBranch }: ConnectNodesParams, ctx?: ToolContext)
            : Promise<ConnectNodesResult> => {
            const semEdicao = readOnlyRefusal('connectNodes')
            if (semEdicao) return semEdicao
            guardEdit(ctx, 'connectNodes')
            const branch = typeof rawBranch === 'string' && rawBranch.trim() ? rawBranch.trim() : undefined
            const store = useFlowStore.getState()
            const canvas = store.canvasApi
            if (!canvas) {
                // Sem canvas, os nós conhecidos são os da fila: uma anotação enfileirada também não liga.
                const target = store.pendingCanvasTarget
                const queued = queuedNodeRefs()
                // Com destino (o fluxo que o createFlow acabou de criar), o fluxo é novo e vazio: os adds
                // enfileirados para ele são TODOS os ids válidos, e um id fora deles certamente não existirá.
                // Devolver ok:true aqui faria o agente resumir "fluxo ligado" e o erro só apareceria na
                // drenagem, num toast. Sem destino, o próximo canvas que abrir pode ser um fluxo existente
                // (com nós que a fila não conhece), então só a anotação é recusada.
                const unknown = target
                    ? [sourceId, targetId].filter(id => !queued.some(n => n.id === id))
                    : []
                // O ramo só se confere quando a origem está na fila (é ela que diz o tipo e os casos do nó).
                const queuedSource = queuedAdds().find(op => op.id === sourceId)
                const queuedBranches = queuedSource ? branchOptions(queuedSource.nodeType, queuedSource.config) : undefined
                const queuedEdges = store.pendingCanvasOps.flatMap(op => (
                    op.kind === 'connect' && (!target || op.workflowId === target)
                        ? [{ sourceId: op.sourceId, targetId: op.targetId, branch: op.branch }] : []))
                const refused = unknown.length
                    ? `unknown node id: ${unknown.join(', ')}`
                    : annotationError(sourceId, targetId, queued)
                        ?? (branch !== undefined && queuedBranches && !queuedBranches.includes(branch)
                            ? branchError(sourceId, branch, queuedBranches) : undefined)
                        ?? unreachableAutoError(sourceId, queuedSource?.nodeType, branch, queuedSource?.config)
                        ?? duplicateError(sourceId, targetId, branch, queuedEdges)
                        ?? branchTakenError(sourceId, targetId, branch, queuedBranches, queuedEdges)
                if (refused) {
                    notifications.show({ color: 'red', message: t('copilot.toasts.connectFailed', { error: refused }) })
                    return { ok: false, error: refused, nodes: queued, ...(queuedBranches ? { branches: queuedBranches } : {}) }
                }
                store.enqueueCanvasOp({ kind: 'connect', sourceId, targetId, ...(branch !== undefined ? { branch } : {}) })
                notifications.show({ color: 'blue', message: t('copilot.toasts.queuedConnection') })
                return { ok: true, sourceId, targetId, ...(branch !== undefined ? { branch } : {}), queued: true }
            }
            const nodes = canvas.listNodes()
            const known = new Set(nodes.map(n => n.id))
            const unknown = [sourceId, targetId].filter(id => !known.has(id))
            // Devolvido ao agente (e não lançado): um erro encerraria o laço sem followUp, e é justamente o
            // resultado com os ids válidos que deixa o agente corrigir a ligação na rodada seguinte.
            const branches = unknown.length ? undefined : canvas.branchesOf(sourceId) ?? undefined
            const source = nodes.find(n => n.id === sourceId)
            const error = unknown.length
                ? `unknown node id: ${unknown.join(', ')}`
                : annotationError(sourceId, targetId, nodes)
                    ?? (branch !== undefined && !(branches ?? []).includes(branch)
                        ? branchError(sourceId, branch, branches ?? []) : undefined)
                    ?? unreachableAutoError(sourceId, source?.nodeType, branch, canvas.configOf(sourceId) ?? undefined)
                    ?? duplicateError(sourceId, targetId, branch, canvas.listEdges())
                    ?? branchTakenError(sourceId, targetId, branch, branches, canvas.listEdges())
            // RCHFLW-149: o canvas devolve false quando não guardou a aresta — e o agente ouve isso, não um ok.
            if (error || !canvas.connectNodes(sourceId, targetId, branch)) {
                const message = error ?? `the canvas did not keep the edge ${sourceId} -> ${targetId}`
                notifications.show({ color: 'red', message: t('copilot.toasts.connectFailed', { error: message }) })
                return { ok: false, error: message, nodes, ...(branches?.length ? { branches } : {}) }
            }
            notifications.show({ color: 'teal', message: t('copilot.toasts.connected', { source: sourceId, target: targetId, branch: branch ? ` (${branch})` : '' }) })
            return { ok: true, sourceId, targetId, ...(branch !== undefined ? { branch } : {}), queued: false }
        },
    })

    // RCHFLW-78: sem estas, todo nó gerado ficava com config {} (llm-chat sem modelo nem prompt, condition
    // sem expressão) e um pedido de "troque o modelo" ou "remova o nó X" só tinha o addNode — que duplicava.
    useFrontendTool({
        name: 'configureNode',
        description: 'Set the configuration and/or the label of a node on the editor canvas. `config` is a JSON '
            + 'object merged into the node config, using ONLY the config keys listed for that node type '
            + '(a null value resets that key to its default). Use the node ids returned by addNode or listed '
            + 'in the context. Returns {ok:true, config} with the resulting config, or {ok:false, error, '
            + 'allowedKeys}: then retry with the allowed keys. Nothing is applied when any key is invalid.',
        parameters: z.object({
            nodeId: z.string().describe('id of the node, as returned by addNode'),
            config: z.union([z.string(), z.record(z.string(), z.unknown())]).optional()
                .describe('JSON object with the config keys to set, e.g. {"systemPrompt":"...","temperature":0.2}'),
            label: z.string().optional().describe('optional new label for the node'),
        }),
        handler: async ({ nodeId, config, label }: ConfigureNodeParams, ctx?: ToolContext)
            : Promise<ConfigureNodeResult> => {
            const semEdicao = readOnlyRefusal('configureNode')
            if (semEdicao) return semEdicao
            guardEdit(ctx, 'configureNode')
            const tool = 'Configure node'
            const parsed = parseConfigArg(config)
            if (!parsed.ok) return refuse(tool, parsed.error)
            if (label !== undefined && (typeof label !== 'string' || !label.trim())) {
                return refuse(tool, 'label must be a non-empty string')
            }
            const newLabel = typeof label === 'string' ? label.trim() : undefined
            if (!parsed.value && newLabel === undefined) {
                return refuse(tool, 'nothing to change: pass config and/or label')
            }

            const canvas = useFlowStore.getState().canvasApi
            const nodes = canvas ? canvas.listNodes() : queuedNodeRefs()
            const node = nodes.find(n => n.id === nodeId)
            if (!node) {
                return refuse(tool, canvas
                    ? `unknown node id: ${nodeId}`
                    : `unknown node id: ${nodeId} (no flow is open in the editor: open the flow first)`, { nodes })
            }
            // Sem config (só o rótulo), não há o que validar — nem um tipo sem chaves conhecidas impede renomear.
            const checked = parsed.value ? validateNodeConfig(node.nodeType, parsed.value) : undefined
            if (checked && !checked.ok) return refuse(tool, checked.error, { allowedKeys: checked.allowedKeys })
            const patch = checked?.ok ? checked.config : { set: {}, unset: [] }
            const badExpression = expressionRefusal(node.nodeType, patch.set, nodes,
                !!canvas || !!useFlowStore.getState().pendingCanvasTarget)
            if (badExpression) return refuse(tool, badExpression, { nodes })
            const current = canvas
                ? canvas.configOf(nodeId) ?? undefined
                : queuedAdds().find(op => op.id === nodeId)?.config
            const badDecision = decisionRefusal(node.nodeType, patch, applyConfig(current, patch),
                createdByCopilotRef.current.has(nodeId) ? undefined : (current ?? {}))
            if (badDecision) return refuse(tool, badDecision)
            const badBase = await knowledgeBaseRefusal(node.nodeType, patch.set)
            if (badBase) return refuse(tool, badBase)

            if (canvas) {
                const result = canvas.configureNode(nodeId, { config: patch.set, unset: patch.unset, label: newLabel })
                if (!result) return refuse(tool, `unknown node id: ${nodeId}`, { nodes })
                notifications.show({ color: 'teal', message: t('copilot.toasts.configured', { label: newLabel ?? node.label, id: nodeId }) })
                return {
                    ok: true, nodeId, label: newLabel ?? node.label,
                    config: visibleConfig(node.nodeType, result), queued: false,
                }
            }
            // Nó ainda na fila: a config entra no próprio op de criação (o nó só passa a existir na drenagem).
            let merged: Record<string, unknown> = {}
            rewriteQueue(ops => ops.map(op => {
                if (op.kind !== 'add' || op.id !== nodeId) return op
                merged = applyConfig(op.config, patch)
                return { ...op, config: merged, ...(newLabel !== undefined ? { label: newLabel } : {}) }
            }))
            notifications.show({ color: 'blue', message: t('copilot.toasts.queuedConfiguration', { label: newLabel ?? node.label }) })
            return {
                ok: true, nodeId, label: newLabel ?? node.label,
                config: visibleConfig(node.nodeType, merged), queued: true,
            }
        },
    })

    useFrontendTool({
        name: 'removeNode',
        description: 'Remove a node, and every edge to or from it, from the editor canvas. Use it to fix a wrong '
            + 'or duplicated node YOU added (instead of adding another one), or when the user explicitly asks to '
            + 'remove a node. Do not remove nodes that were already in the flow on your own initiative: removing '
            + 'one asks the user to confirm, and {ok:false, declined:true} means the user said no — keep the node '
            + 'and do not ask again. Returns {ok:true, removedEdges} or {ok:false, error, nodes} for an unknown id.',
        parameters: z.object({ nodeId: z.string().describe('id of the node to remove') }),
        handler: async ({ nodeId }: RemoveNodeParams, ctx?: ToolContext): Promise<RemoveNodeResult> => {
            const semEdicao = readOnlyRefusal('removeNode')
            if (semEdicao) return semEdicao
            guardEdit(ctx, 'removeNode')
            const tool = 'Remove node'
            const canvas = useFlowStore.getState().canvasApi
            if (canvas) {
                const nodes = canvas.listNodes()
                const node = nodes.find(n => n.id === nodeId)
                if (!node) return refuse(tool, `unknown node id: ${nodeId}`, { nodes })
                if (!createdByCopilotRef.current.has(nodeId)
                    && !(await confirmCopilotNodeRemoval(t, { id: nodeId, label: node.label }))) {
                    // Recusa, não erro: o agente precisa ler que foi o usuário que disse não, para não insistir.
                    notifications.show({ color: 'orange', message: t('copilot.toasts.kept', { label: node.label, id: nodeId }) })
                    return {
                        ok: false, declined: true,
                        error: `the user declined removing node ${nodeId}: it was already in the flow; keep it`,
                    }
                }
                // Relido depois da confirmação: com o modal aberto, o usuário pode ter apagado o nó ou saído do
                // editor (o canvas desmonta e a API dele deixa de valer).
                const live = useFlowStore.getState().canvasApi
                if (!live) return refuse(tool, `node ${nodeId} not removed: the flow was closed in the editor`)
                const liveNodes = live.listNodes()
                if (!liveNodes.some(n => n.id === nodeId)) {
                    return refuse(tool, `unknown node id: ${nodeId}`, { nodes: liveNodes })
                }
                const removedEdges = live.listEdges()
                    .filter(e => e.sourceId === nodeId || e.targetId === nodeId).length
                if (!live.removeNode(nodeId)) return refuse(tool, `unknown node id: ${nodeId}`, { nodes: liveNodes })
                notifications.show({ color: 'teal', message: t('copilot.toasts.removed', { label: node.label, id: nodeId }) })
                return { ok: true, nodeId, removedEdges, queued: false }
            }
            const queued = queuedNodeRefs()
            if (!queued.some(n => n.id === nodeId)) {
                return refuse(tool, `unknown node id: ${nodeId} (no flow is open in the editor: open the flow first)`,
                    { nodes: queued })
            }
            // Na fila, o nó e as ligações pedidas para ele saem juntos — um connect órfão viraria toast de erro
            // na drenagem.
            let removedEdges = 0
            rewriteQueue(ops => ops.filter(op => {
                if (op.kind === 'add') return op.id !== nodeId
                const touches = op.sourceId === nodeId || op.targetId === nodeId
                if (touches) removedEdges++
                return !touches
            }))
            notifications.show({ color: 'blue', message: t('copilot.toasts.removedQueuedNode', { id: nodeId }) })
            return { ok: true, nodeId, removedEdges, queued: true }
        },
    })

    useFrontendTool({
        name: 'removeEdge',
        description: 'Remove the edge from sourceId to targetId on the editor canvas (e.g. to reconnect a node '
            + 'elsewhere). Optional `branch` removes only the edge of that branch: one pair may hold one edge per '
            + 'branch (switch cases going to the same node), and without branch the call is refused when the pair '
            + 'holds several branches. Returns {ok:true, removed, removedBranches} or {ok:false, error, edges}.',
        parameters: z.object({
            sourceId: z.string().describe('id of the source node of the edge'),
            targetId: z.string().describe('id of the target node of the edge'),
            branch: z.string().optional()
                .describe('optional branch of the edge to remove: a switch case, true/false, AUTO/REVIEW/ESCALATE'),
        }),
        handler: async ({ sourceId, targetId, branch: rawBranch }: RemoveEdgeParams, ctx?: ToolContext)
            : Promise<RemoveEdgeResult> => {
            const semEdicao = readOnlyRefusal('removeEdge')
            if (semEdicao) return semEdicao
            guardEdit(ctx, 'removeEdge')
            const tool = 'Remove edge'
            const branch = typeof rawBranch === 'string' && rawBranch.trim() ? rawBranch.trim() : undefined
            const canvas = useFlowStore.getState().canvasApi
            if (canvas) {
                const edges: CanvasEdgeRef[] = canvas.listEdges().map(({ sourceId: s, targetId: t, branch: b }) => (
                    { sourceId: s, targetId: t, ...(b ? { branch: b } : {}) }))
                const ambiguous = severalBranchesError(sourceId, targetId, branch, edges)
                if (ambiguous) return refuse(tool, ambiguous, { edges })
                const removedBranches = branchesBetween(sourceId, targetId, branch, edges)
                const removed = canvas.removeEdge(sourceId, targetId, branch)
                if (!removed) return refuse(tool, `no edge ${edgeLabel(sourceId, targetId, branch)}`, { edges })
                notifications.show({ color: 'teal', message: t('copilot.toasts.removedEdge', { edge: edgeLabel(sourceId, targetId, branch) }) })
                return {
                    ok: true, sourceId, targetId, removed, queued: false,
                    ...(removedBranches.length ? { removedBranches } : {}),
                }
            }
            // Mesmo recorte do queuedAdds: com destino, só as ligações pedidas para o fluxo que vai abrir.
            const target = useFlowStore.getState().pendingCanvasTarget
            const queuedConnects = useFlowStore.getState().pendingCanvasOps
                .filter(op => op.kind === 'connect' && (!target || op.workflowId === target))
            const edges: CanvasEdgeRef[] = queuedConnects.flatMap(op => (op.kind === 'connect'
                ? [{ sourceId: op.sourceId, targetId: op.targetId, ...(op.branch ? { branch: op.branch } : {}) }]
                : []))
            const ambiguous = severalBranchesError(sourceId, targetId, branch, edges)
            if (ambiguous) return refuse(tool, ambiguous, { edges })
            const isMatch = (op: CanvasOp) => queuedConnects.includes(op)
                && op.kind === 'connect' && op.sourceId === sourceId && op.targetId === targetId
                && (branch === undefined || op.branch === branch)
            const removed = queuedConnects.filter(isMatch).length
            if (!removed) {
                return refuse(tool, `no edge ${edgeLabel(sourceId, targetId, branch)} (no flow is open in the editor)`,
                    { edges })
            }
            const removedBranches = branchesBetween(sourceId, targetId, branch, edges)
            rewriteQueue(ops => ops.filter(op => !isMatch(op)))
            notifications.show({ color: 'blue', message: t('copilot.toasts.removedQueuedEdge', { edge: edgeLabel(sourceId, targetId, branch) }) })
            return {
                ok: true, sourceId, targetId, removed, queued: true,
                ...(removedBranches.length ? { removedBranches } : {}),
            }
        },
    })

    // Data e hora atuais (RCHFLW-98) num filho: o relógio vira a cada minuto sem renderizar o operador de novo.
    return <CopilotClockContext />
}
