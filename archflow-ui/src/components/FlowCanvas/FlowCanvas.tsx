import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  Panel,
  BackgroundVariant,
  ConnectionLineType,
  addEdge,
  useNodesState,
  useEdgesState,
  type Node,
  type Edge,
  type Connection,
  type OnConnect,
  type OnConnectEnd,
  type NodeTypes,
  type ReactFlowInstance,
  type XYPosition,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import dagre from '@dagrejs/dagre'
import { ActionIcon, Group, Tooltip } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import {
  IconArrowBackUp, IconArrowForwardUp, IconLayoutDistributeHorizontal,
} from '@tabler/icons-react'

import {
  AgentNode, ControlNode, DataNode, ToolNode, VectorNode, IONode,
  KnowledgeNode, IntegrationNode,
  StickyNoteNode, GroupFrameNode, SectionDividerNode,
} from './nodes/index'
import { FlowEdge }      from './edges/FlowEdge'
import { EdgeEditContext, type EdgeDataPatch } from './edges/edgeEdit'
import { useFlowStore, type CanvasApi }  from './store/useFlowStore'
import { branchOptions, defaultBranch, renamedCase } from './branches'
import { ANNOTATION_COMPONENT_IDS, NODE_CATEGORIES, NODE_TYPE_TO_CATEGORY } from './constants'
import type { FlowNodeData, WorkflowData } from './types'
import { CanvasOutline } from './CanvasOutline'
import { AddNodeMenu } from './AddNodeMenu'
import { DisconnectedNodesWarning } from './DisconnectedNodesWarning'
import { withEdge } from './parallelEdges'
import { cascadePosition, freePosition, isInView, newNodeId, nodeCentre } from './nodePlacement'

// ── Registro de tipos ────────────────────────────────────────────
const nodeTypes: NodeTypes = {
  agent:       AgentNode,
  control:     ControlNode,
  data:        DataNode,
  tool:        ToolNode,
  vector:      VectorNode,
  io:          IONode,
  knowledge:   KnowledgeNode,
  integration: IntegrationNode,
  // Auxiliary shapes — render under their componentId so the drop
  // handler in `onDrop` resolves to the right component (we use the
  // componentId as the React Flow `type`, not the category).
  'sticky-note':     StickyNoteNode,
  'group-frame':     GroupFrameNode,
  'section-divider': SectionDividerNode,
}

const edgeTypes = {
  flow: FlowEdge,
}

// Annotation shapes are excluded from autolayout and from the
// on-connection-drop menu — they are canvas furniture, not steps.

const ANNOTATION_DEFAULT_SIZE: Record<string, { width: number; height: number }> = {
  'sticky-note':     { width: 220, height: 140 },
  'group-frame':     { width: 360, height: 220 },
  'section-divider': { width: 480, height: 36  },
}

/** Passo, em px do fluxo, entre o original e cada colagem (e entre colagens seguidas). */
const PASTE_OFFSET = 32

interface CanvasSnapshot {
  nodes: Node<FlowNodeData>[]
  edges: Edge[]
}

/** Builds a canvas node for a palette entry at the given flow position. */
function buildPaletteNode(
  info: { componentId: string; label: string; nodeType?: string },
  position: XYPosition,
  id: string,
  config: Record<string, unknown> = {},
): Node<FlowNodeData> {
  const category = NODE_TYPE_TO_CATEGORY[info.componentId] ?? 'tool'
  const isAnnotation = category === 'annotation'
  return {
    id,
    type: isAnnotation ? info.componentId : category,
    position,
    ...(isAnnotation ? { ...ANNOTATION_DEFAULT_SIZE[info.componentId] } : {}),
    data: {
      label:       info.label,
      componentId: info.componentId,
      nodeType:    info.nodeType ?? info.componentId,
      status:      'idle',
      config,
    },
  }
}

// ── Props públicas do FlowCanvas ─────────────────────────────────
export interface FlowCanvasProps {
  initialWorkflow?: WorkflowData | null
  readonly?: boolean
  showMinimap?: boolean
  showGrid?: boolean
  onNodeSelect?: (nodeId: string | null, data: FlowNodeData | null) => void
  onWorkflowChange?: (workflow: WorkflowData) => void
  onExecutionRequest?: () => void
  /**
   * Quando falso, o canvas continua montado (estado e histórico intactos) mas não reage a atalhos de
   * teclado globais. O editor mantém o canvas montado e oculto enquanto a aba Código está aberta —
   * sem isso, Ctrl+Z/Ctrl+V/Delete digitados fora do textarea mexeriam num canvas que o usuário não vê.
   */
  keyboardActive?: boolean
  /**
   * Id do fluxo mostrado. A fila do copiloto pode trazer edições destinadas a um fluxo específico (o que
   * o createFlow acabou de criar): só um canvas deste fluxo as drena — ver CanvasOp.workflowId.
   */
  workflowId?: string
}

// ── Componente ───────────────────────────────────────────────────
export function FlowCanvas({
  initialWorkflow,
  readonly = false,
  showMinimap = true,
  showGrid = true,
  onNodeSelect,
  onWorkflowChange,
  onExecutionRequest,
  keyboardActive = true,
  workflowId,
}: FlowCanvasProps) {
  const rfInstanceRef = useRef<ReactFlowInstance<Node<FlowNodeData>, Edge> | null>(null)

  const initialNodes = useMemo(
    () => initialWorkflow ? workflowToNodes(initialWorkflow) : [],
    [initialWorkflow]
  )
  const initialEdges = useMemo(
    () => initialWorkflow ? workflowToEdges(initialWorkflow) : [],
    [initialWorkflow]
  )

  const { t } = useTranslation()
  const [outlineOpen, setOutlineOpen] = useState(false)
  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges)

  const {
    executionState,
    setNodes: syncNodes,
    setEdges: syncEdges,
    nodes: storeNodes,
    setCanvasApi,
    replaceCanvas,
    selectNode,
    clearSelection,
  } = useFlowStore()

  // Track whether an update came from the store (PropertyPanel edit)
  // or from React Flow (drag/drop, connect, delete). Prevents ping-pong
  // between the two sync effects during remount.
  const fromStoreRef = useRef(false)
  const localNodesRef = useRef(nodes)
  localNodesRef.current = nodes
  const localEdgesRef = useRef(edges)
  localEdgesRef.current = edges
  const wrapperRef = useRef<HTMLDivElement | null>(null)

  // ── Undo/redo history ──────────────────────────────────────────
  // Snapshots of the local React Flow state, captured BEFORE each
  // discrete mutation (add / connect / delete / move / config edit).
  // Node data objects are updated immutably everywhere, so snapshots
  // can hold references without deep-cloning.
  const historyRef = useRef<{ past: CanvasSnapshot[]; future: CanvasSnapshot[] }>({ past: [], future: [] })
  // Aresta → o ramo em que estava antes de acompanhar o rename de um caso do switch (RCHFLW-147). A digitação no
  // painel chega tecla a tecla, e cada tecla dentro de um caso parece um rename; esta memória é o que permite voltar
  // a aresta ao ramo original quando a edição acaba não sendo rename (ver followCaseEdit).
  const caseFollowOriginRef = useRef(new Map<string, string>())
  const lastPushRef = useRef<{ reason: string; at: number }>({ reason: '', at: 0 })
  const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false })

  const syncHistoryState = useCallback(() => {
    const h = historyRef.current
    setHistoryState({ canUndo: h.past.length > 0, canRedo: h.future.length > 0 })
  }, [])

  const pushHistory = useCallback((reason: string, coalesce = false) => {
    const now = Date.now()
    // Outra ação no canvas (ligar, apagar, mudar o ramo à mão...) encerra a edição de casos em andamento: a origem
    // guardada de um rename não deve reaparecer depois dela.
    if (reason !== 'config') caseFollowOriginRef.current.clear()
    // Coalesce bursts of the same edit (e.g. typing in the PropertyPanel)
    // into a single undo step.
    if (coalesce && reason === lastPushRef.current.reason && now - lastPushRef.current.at < 800) {
      lastPushRef.current.at = now
      return
    }
    lastPushRef.current = { reason, at: now }
    const h = historyRef.current
    h.past.push({ nodes: localNodesRef.current, edges: localEdgesRef.current })
    if (h.past.length > 100) h.past.shift()
    h.future = []
    syncHistoryState()
  }, [syncHistoryState])

  const applySnapshot = useCallback((s: CanvasSnapshot) => {
    // Desfazer/refazer devolve casos e arestas juntos; a origem guardada de um rename em andamento não vale mais.
    caseFollowOriginRef.current.clear()
    setNodes(s.nodes)
    setEdges(s.edges)
    // Restore the store wholesale too: the RF→store merge keeps the
    // store's `data` for existing ids, so config undo needs this.
    replaceCanvas(s.nodes, s.edges)
    onNodeSelect?.(null, null)
  }, [setNodes, setEdges, replaceCanvas, onNodeSelect])

  const undo = useCallback(() => {
    const h = historyRef.current
    const prev = h.past.pop()
    if (!prev) return
    h.future.push({ nodes: localNodesRef.current, edges: localEdgesRef.current })
    applySnapshot(prev)
    lastPushRef.current = { reason: '', at: 0 }
    syncHistoryState()
  }, [applySnapshot, syncHistoryState])

  const redo = useCallback(() => {
    const h = historyRef.current
    const next = h.future.pop()
    if (!next) return
    h.past.push({ nodes: localNodesRef.current, edges: localEdgesRef.current })
    applySnapshot(next)
    lastPushRef.current = { reason: '', at: 0 }
    syncHistoryState()
  }, [applySnapshot, syncHistoryState])

  useEffect(() => {
    setNodes(initialNodes)
    setEdges(initialEdges)
    replaceCanvas(initialNodes, initialEdges)
    // A (re)loaded workflow starts a fresh history timeline.
    historyRef.current = { past: [], future: [] }
    caseFollowOriginRef.current.clear()
    lastPushRef.current = { reason: '', at: 0 }
    syncHistoryState()
  }, [initialEdges, initialNodes, replaceCanvas, setEdges, setNodes, syncHistoryState])

  // React Flow → Zustand: publish local node/edge changes so PropertyPanel
  // can read the latest config via `selectedNodeData`, and so
  // `getCanvasSnapshot()` returns current state for the save flow.
  useEffect(() => {
    if (fromStoreRef.current) {
      fromStoreRef.current = false
      return
    }
    syncNodes(nodes)
  }, [nodes, syncNodes])

  useEffect(() => {
    syncEdges(edges)
  }, [edges, syncEdges])

  // Zustand → React Flow: apply `updateNodeConfig`/`updateNodeLabel`
  // mutations from PropertyPanel back into React Flow's state. We only
  // touch nodes whose id exists on the canvas and whose data reference
  // differs, so the no-op path is free.
  useEffect(() => {
    if (storeNodes.length === 0) return
    const current = localNodesRef.current
    // Guard against stale store data from a previous FlowCanvas mount:
    // if the store's node ids don't match the canvas, skip.
    const canvasIds = new Set(current.map(n => n.id))
    const matching = storeNodes.filter(s => canvasIds.has(s.id))
    if (matching.length === 0) return

    let changed = false
    const caseEdits: { nodeId: string; before: FlowNodeData['config']; after: FlowNodeData['config'] }[] = []
    const next = current.map(n => {
      const storeNode = matching.find(s => s.id === n.id)
      if (!storeNode || storeNode.data === n.data) return n
      changed = true
      if (storeNode.data.nodeType === 'switch') {
        caseEdits.push({ nodeId: n.id, before: n.data.config, after: storeNode.data.config })
      }
      return { ...n, data: storeNode.data }
    })
    if (changed) {
      // PropertyPanel edits land here — one (coalesced) undo step.
      pushHistory('config', true)
      fromStoreRef.current = true
      setNodes(next)
      // O caso renomeado no painel leva junto as arestas que estavam nele (RCHFLW-147), no mesmo passo de undo.
      // Calculado uma vez sobre o estado atual e aplicado por id: o updater do setEdges pode rodar mais de uma vez,
      // e a memória de origem (caseFollowOriginRef) não pode mudar a cada chamada.
      if (caseEdits.length) {
        const patch = new Map<string, string>()
        let eds = localEdgesRef.current
        for (const c of caseEdits) {
          eds = followCaseEdit(eds, c.nodeId, c.before, c.after, caseFollowOriginRef.current, patch)
        }
        if (patch.size) {
          localEdgesRef.current = eds
          setEdges(cur => cur.map(e => (patch.has(e.id) ? { ...e, data: { ...e.data, branch: patch.get(e.id) } } : e)))
        }
      }
    }
  }, [storeNodes, setNodes, setEdges, pushHistory])

  // Edição na própria aresta (ramo, condição): um passo de undo, como toda outra edição do canvas (RCHFLW-188,
  // item 10). A digitação da condição se junta num passo só, como a do painel de propriedades.
  const editEdge = useCallback((edgeId: string, changes: EdgeDataPatch) => {
    pushHistory(`edge:${edgeId}:${'condition' in changes ? 'condition' : 'branch'}`, 'condition' in changes)
    const apply = (eds: Edge[]) => eds.map(e => (e.id === edgeId ? { ...e, data: { ...e.data, ...changes } } : e))
    localEdgesRef.current = apply(localEdgesRef.current)
    setEdges(apply)
  }, [pushHistory, setEdges])

  // ── API imperativa p/ o copilot global e o palette (click-to-add) ──
  // Por ref: com o t nas dependências, uma troca de idioma registraria a API de novo sem necessidade.
  const tRef = useRef(t)
  tRef.current = t
  // Idem para o callback de seleção, que o editor recria a cada render.
  const onNodeSelectRef = useRef(onNodeSelect)
  onNodeSelectRef.current = onNodeSelect
  useEffect(() => {
    if (readonly) return
    // Durante a drenagem da fila o enquadramento é um fitView só, no fim; centralizar nó a nó brigaria com ele.
    let draining = false
    const api: CanvasApi = {
      addNode: ({ nodeType, label, position, id: wanted, config, placement }) => {
        const current = localNodesRef.current
        const taken = new Set(current.map(n => n.id))
        const id = wanted && !taken.has(wanted) ? wanted : newNodeId(taken)
        const rect = wrapperRef.current?.getBoundingClientRect()
        const rf = rfInstanceRef.current
        const free = !position && placement === 'free'
        // Copiloto (placement 'free'): a vaga livre mais próxima do centro da viewport, para nós adicionados
        // em sequência não caírem uns sobre os outros (RCHFLW-77). Paleta: o posicionamento de sempre —
        // centro da viewport, deslocado um pouco a cada nó.
        const pos = position ?? (free
          ? freePosition(
              rect && rf
                ? rf.screenToFlowPosition({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 })
                : { x: 240, y: 165 },
              current)
          : rect && rf
            // Em cascata a partir do centro, pulando o degrau já ocupado (QA8): com `(quantidade % 3) * 28` o 4º nó
            // caía exatamente sobre o 1º.
            ? cascadePosition(rf.screenToFlowPosition({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }),
                current)
            : { x: 120 + (current.length % 5) * 220, y: 120 + Math.floor(current.length / 5) * 130 })
        pushHistory('add')
        const node = buildPaletteNode({ componentId: nodeType, label: label ?? nodeType }, pos, id, { ...config })
        // O ref só seria atualizado no próximo render, e a fila do copiloto chama várias operações seguidas
        // sem render no meio: a vaga do nó seguinte e o connect que cita este nó precisam enxergá-lo já.
        localNodesRef.current = [...current, node]
        setNodes(nds => [...nds, node])
        // A vaga livre do copiloto pode cair fora da tela, e o addNode (com o editor aberto) pareceria não
        // ter feito nada: centraliza no nó novo, sem mudar o zoom — um fitView a cada nó afastaria o fluxo
        // inteiro.
        if (free && !draining && rect && rf) {
          const topLeft = rf.screenToFlowPosition({ x: rect.left, y: rect.top })
          const bottomRight = rf.screenToFlowPosition({ x: rect.right, y: rect.bottom })
          const view = {
            x: topLeft.x, y: topLeft.y, width: bottomRight.x - topLeft.x, height: bottomRight.y - topLeft.y,
          }
          if (!isInView(pos, view)) {
            const c = nodeCentre(pos)
            void rf.setCenter(c.x, c.y, { zoom: rf.getZoom(), duration: 200 })
          }
        }
        return id
      },
      connectNodes: (sourceId, targetId, branch) => {
        // Só passos ligam: anotações não têm handles, e a aresta numa delas ficaria invisível e sem efeito.
        const ids = new Set(localNodesRef.current.filter(n => !ANNOTATION_COMPONENT_IDS.has(n.type ?? '')).map(n => n.id))
        if (!ids.has(sourceId) || !ids.has(targetId)) return false
        // O ramo pedido tem de ser do nó de origem: um "AUTO" numa condição viraria uma aresta que nunca segue.
        if (branch !== undefined && !(api.branchesOf(sourceId) ?? []).includes(branch)) return false
        const data = branch !== undefined
          ? { isErrorPath: false, branch }
          : defaultEdgeData(sourceId, localNodesRef.current, localEdgesRef.current)
        const edgeBranch = (data as { branch?: string }).branch
        const edge: Edge = {
          // O ramo entra no id: dois casos do mesmo switch para o mesmo destino, no mesmo milissegundo, teriam o
          // mesmo id (e a mesma key no React).
          id: `e-${sourceId}-${targetId}${edgeBranch ? `-${edgeBranch}` : ''}-${Date.now()}`,
          source: sourceId, target: targetId, type: 'flow', animated: false, data,
        }
        // RCHFLW-149: o addEdge do React Flow descartava calado a 2ª aresta do mesmo par (o ramo não conta) e isto
        // devolvia true; o copiloto resumia "ligado" e o caso ficava sem caminho. withEdge aceita o ramo paralelo e
        // devolve null para a ligação que já existe — e então o canvas diz que não ligou.
        const next = withEdge(localEdgesRef.current, edge)
        if (!next) return false
        pushHistory('connect')
        // Mesmo motivo do addNode: o ramo padrão (true/false…) do connect seguinte depende das arestas já
        // criadas neste lote, e o snapshot de undo também.
        localEdgesRef.current = next
        setEdges(eds => withEdge(eds, edge) ?? eds)
        return true
      },
      branchesOf: (nodeId) => {
        const node = localNodesRef.current.find(n => n.id === nodeId)
        return node ? branchOptions(String(node.data?.nodeType ?? ''), node.data?.config) : null
      },
      configOf: (nodeId) => {
        const node = localNodesRef.current.find(n => n.id === nodeId)
        return node ? { ...(node.data?.config ?? {}) } : null
      },
      insertBefore: (nodeId, targetId) => {
        const current = localNodesRef.current
        if (nodeId === targetId || !current.some(n => n.id === nodeId) || !current.some(n => n.id === targetId)) {
          return null
        }
        pushHistory('connect')
        // As arestas que chegavam ao alvo passam a chegar ao nó novo, com o mesmo data (ramo, condição, caminho de
        // erro): "aprovação antes da resposta do LLM" põe a aprovação no ramo em que o LLM estava, não ao lado.
        const retarget = (eds: Edge[]) => eds.map(e => {
          if (e.target !== targetId || e.source === nodeId) return e
          return { ...e, target: nodeId, targetHandle: undefined }
        })
        const before = localEdgesRef.current
        const rewired = before.filter(e => e.target === targetId && e.source !== nodeId).length
        const moved = retarget(before)
        const edge: Edge = {
          id: `e-${nodeId}-${targetId}-${Date.now()}`,
          source: nodeId, target: targetId, type: 'flow', animated: false,
          data: defaultEdgeData(nodeId, current, moved),
        }
        localEdgesRef.current = addEdge(edge, moved)
        setEdges(eds => addEdge(edge, retarget(eds)))
        return rewired
      },
      listNodes: () => localNodesRef.current.map(n => ({
        id: n.id,
        label: String(n.data?.label ?? n.id),
        nodeType: String(n.data?.nodeType ?? ''),
      })),
      listEdges: () => localEdgesRef.current.map(e => {
        const branch = (e.data as { branch?: string } | undefined)?.branch
        return { id: e.id, sourceId: e.source, targetId: e.target, ...(branch ? { branch } : {}) }
      }),
      configureNode: (nodeId, { config, unset, label }) => {
        const current = localNodesRef.current
        const target = current.find(n => n.id === nodeId)
        if (!target) return null
        pushHistory('configure')
        const merged: Record<string, unknown> = { ...(target.data.config ?? {}), ...(config ?? {}) }
        for (const key of unset ?? []) delete merged[key]
        const data: FlowNodeData = {
          ...target.data,
          config: merged,
          ...(label !== undefined ? { label } : {}),
        }
        const swap = (nds: Node<FlowNodeData>[]) => nds.map(n => (n.id === nodeId ? { ...n, data } : n))
        localNodesRef.current = swap(current)
        // Funcional, como o addNode: um nó criado no mesmo lote ainda pode estar num updater pendente.
        setNodes(swap)
        // O copiloto renomeando um caso do switch (ate_200 → ate_500) move a aresta junto (RCHFLW-147): antes ela
        // ficava no nome antigo, que nenhum valor alcança, e o copiloto dizia "atualizado com sucesso".
        const rename = target.data.nodeType === 'switch' ? renamedCase(target.data.config, merged) : null
        if (rename) {
          const follow = (eds: Edge[]) => followCaseRename(eds, nodeId, rename)
          localEdgesRef.current = follow(localEdgesRef.current)
          setEdges(follow)
        }
        // O espelho do store precisa do MESMO objeto data: o RF→store mantém o data que o store já tinha
        // para ids conhecidos, e o store→RF devolveria ao canvas a config antiga (desfazendo esta). Com o
        // mesmo objeto nos dois, os dois efeitos de sincronia veem "nada mudou". E o painel de
        // propriedades, se este nó estiver selecionado, mostra a config nova na hora.
        useFlowStore.setState(s => ({
          nodes: s.nodes.map(n => (n.id === nodeId ? { ...n, data } : n)),
          selectedNodeData: s.selectedNodeId === nodeId ? data : s.selectedNodeData,
        }))
        return merged
      },
      removeNode: (nodeId) => {
        const current = localNodesRef.current
        if (!current.some(n => n.id === nodeId)) return false
        pushHistory('remove')
        // As arestas do nó saem junto: uma aresta para um nó que não existe some do desenho mas ficaria no
        // documento salvo (steps[].connections), apontando para o vazio.
        const keepNodes = (nds: Node<FlowNodeData>[]) => nds.filter(n => n.id !== nodeId)
        const keepEdges = (eds: Edge[]) => eds.filter(e => e.source !== nodeId && e.target !== nodeId)
        localNodesRef.current = keepNodes(current)
        localEdgesRef.current = keepEdges(localEdgesRef.current)
        setNodes(keepNodes)
        setEdges(keepEdges)
        // O painel não pode continuar mostrando (e editando) um nó que saiu do canvas.
        if (useFlowStore.getState().selectedNodeId === nodeId) {
          clearSelection()
          onNodeSelectRef.current?.(null, null)
        }
        return true
      },
      removeEdge: (sourceId, targetId, branch) => {
        const keep = (eds: Edge[]) => eds.filter(e => !(e.source === sourceId && e.target === targetId
          && (branch === undefined || (e.data as { branch?: string } | undefined)?.branch === branch)))
        const current = localEdgesRef.current
        const removed = current.length - keep(current).length
        if (!removed) return 0
        pushHistory('remove-edge')
        localEdgesRef.current = keep(current)
        setEdges(keep)
        return removed
      },
    }
    setCanvasApi(api)
    // Apply edits queued before this canvas existed (copilot: create flow -> add nodes).
    const drain = setTimeout(() => {
      const ops = useFlowStore.getState().takePendingCanvasOps(workflowId)
      draining = true
      // Se o id escolhido na fila já estava ocupado neste canvas, o nó ganhou outro: os connects da
      // mesma fila precisam seguir o nó criado, não o que já existia com aquele id.
      const renamed = new Map<string, string>()
      for (const op of ops) {
        if (op.kind === 'add') {
          const id = api.addNode({ ...op, placement: 'free' })
          if (op.id && op.id !== id) renamed.set(op.id, id)
          continue
        }
        const sourceId = renamed.get(op.sourceId) ?? op.sourceId
        const targetId = renamed.get(op.targetId) ?? op.targetId
        // Falhava calado: o usuário via os nós soltos sem saber que uma ligação pedida se perdeu.
        if (!api.connectNodes(sourceId, targetId, op.branch)) {
          notifications.show({
            color: 'red',
            message: tRef.current('copilot.errors.queuedConnectFailed', { source: sourceId, target: targetId }),
          })
        }
      }
      draining = false
      if (ops.some(op => op.kind === 'add')) rfInstanceRef.current?.fitView({ padding: 0.2 })
    }, 0)
    return () => { clearTimeout(drain); setCanvasApi(null) }
  }, [readonly, workflowId, setCanvasApi, setNodes, setEdges, pushHistory, clearSelection])

  // ── Conexão entre nós ──────────────────────────────────────────
  const onConnect: OnConnect = useCallback(
    (params: Connection) => {
      // O addEdge descartava calado a 2ª aresta do mesmo par (os nós têm um handle de saída só): o usuário não
      // conseguia desenhar à mão o "media e baixa para a mesma resposta" que o copiloto monta (RCHFLW-149). Com o
      // ramo livre seguinte ela entra ao lado; a ligação que já existe é recusada com aviso, não some.
      const data = defaultEdgeData(params.source, localNodesRef.current, localEdgesRef.current)
      const edge: Edge = {
        ...params,
        id: `e-${params.source}-${params.target}${data.branch ? `-${data.branch}` : ''}-${Date.now()}`,
        type: 'flow',
        animated: false,
        data,
      }
      const next = withEdge(localEdgesRef.current, edge)
      if (!next) {
        notifications.show({ color: 'orange', message: tRef.current('editor.edgeAlreadyExists') })
        return
      }
      pushHistory('connect')
      localEdgesRef.current = next
      setEdges(eds => withEdge(eds, edge) ?? eds)
    },
    [setEdges, pushHistory]
  )

  // ── Menu "solte para adicionar" ao largar uma conexão no vazio ──
  // n8n-style: dragging a connection and releasing it on empty canvas
  // opens a searchable node menu; picking an entry creates the node at
  // the drop point and connects it to the origin.
  const [connectMenu, setConnectMenu] = useState<null | {
    left: number
    top: number
    flowPos: XYPosition
    fromNodeId: string
    fromHandleType: 'source' | 'target'
  }>(null)

  const onConnectEnd: OnConnectEnd = useCallback((event, connectionState) => {
    if (readonly || connectionState.isValid || !connectionState.fromNode) return
    if (!rfInstanceRef.current || !wrapperRef.current) return
    const { clientX, clientY } =
      'changedTouches' in event ? event.changedTouches[0] : event
    const rect = wrapperRef.current.getBoundingClientRect()
    setConnectMenu({
      left: Math.min(clientX - rect.left, rect.width - 260),
      top: Math.min(clientY - rect.top, rect.height - 320),
      flowPos: rfInstanceRef.current.screenToFlowPosition({ x: clientX, y: clientY }),
      fromNodeId: connectionState.fromNode.id,
      fromHandleType: connectionState.fromHandle?.type ?? 'source',
    })
  }, [readonly])

  const addConnectedNode = useCallback((info: { componentId: string; label: string }) => {
    if (!connectMenu) return
    pushHistory('add')
    const id = `node-${Date.now()}`
    const node = buildPaletteNode(info, connectMenu.flowPos, id)
    setNodes(nds => [...nds, node])
    const [source, target] = connectMenu.fromHandleType === 'source'
      ? [connectMenu.fromNodeId, id]
      : [id, connectMenu.fromNodeId]
    setEdges(eds => addEdge(
      { id: `e-${source}-${target}`, source, target, type: 'flow', animated: false,
        data: defaultEdgeData(source, localNodesRef.current, eds) },
      eds))
    setConnectMenu(null)
  }, [connectMenu, pushHistory, setNodes, setEdges])

  // ── Copiar / colar / duplicar seleção ──────────────────────────
  // `pastes` conta as colagens desde a última cópia: cada colagem cai PASTE_OFFSET adiante da anterior.
  // Com o deslocamento fixo em relação ao original, duas colagens caíam na mesma posição, uma em cima da
  // outra, e pareciam uma só (RCHFLW-93). O Ctrl+D (copia + cola) segue a mesma regra: copiar zera a
  // conta, então a duplicata fica a um passo do nó duplicado.
  const clipboardRef = useRef<(CanvasSnapshot & { pastes: number }) | null>(null)

  const copySelection = useCallback(() => {
    let selected = localNodesRef.current.filter(n => n.selected)
    if (!selected.length) {
      // Single-click selection is tracked in the store (PropertyPanel
      // flow), not necessarily as React Flow's `selected` flag — fall
      // back to it so copy/duplicate work on the clicked node.
      const sid = useFlowStore.getState().selectedNodeId
      selected = sid ? localNodesRef.current.filter(n => n.id === sid) : []
    }
    if (!selected.length) return false
    const ids = new Set(selected.map(n => n.id))
    clipboardRef.current = {
      nodes: selected,
      edges: localEdgesRef.current.filter(e => ids.has(e.source) && ids.has(e.target)),
      pastes: 0,
    }
    return true
  }, [])

  const pasteClipboard = useCallback(() => {
    const clip = clipboardRef.current
    if (!clip?.nodes.length) return
    pushHistory('paste')
    clip.pastes += 1
    const offset = PASTE_OFFSET * clip.pastes
    // newNodeId, e não node-<Date.now()>-<i>: duas colagens no mesmo milissegundo davam o mesmo id.
    const taken = new Set(localNodesRef.current.map(n => n.id))
    const idMap = new Map<string, string>()
    const newNodes = clip.nodes.map(n => {
      const nid = newNodeId(taken)
      taken.add(nid)
      idMap.set(n.id, nid)
      return {
        ...n,
        id: nid,
        position: { x: n.position.x + offset, y: n.position.y + offset },
        selected: true,
        data: { ...n.data, config: { ...n.data.config } },
      }
    })
    const newEdges = clip.edges.map((e, i) => ({
      ...e,
      id: `e-${idMap.get(e.source)}-${idMap.get(e.target)}-${i}`,
      source: idMap.get(e.source)!,
      target: idMap.get(e.target)!,
      selected: false,
    }))
    setNodes(nds => [...nds.map(n => ({ ...n, selected: false })), ...newNodes])
    setEdges(eds => [...eds, ...newEdges])
  }, [pushHistory, setNodes, setEdges])

  const duplicateSelection = useCallback(() => {
    if (copySelection()) pasteClipboard()
  }, [copySelection, pasteClipboard])

  // ── Autolayout (dagre, LR) ──────────────────────────────────────
  const tidyUp = useCallback(() => {
    const regular = localNodesRef.current.filter(n => !ANNOTATION_COMPONENT_IDS.has(n.type ?? ''))
    if (regular.length < 2) return
    pushHistory('tidy')
    const g = new dagre.graphlib.Graph()
    g.setGraph({ rankdir: 'LR', nodesep: 48, ranksep: 96 })
    g.setDefaultEdgeLabel(() => ({}))
    regular.forEach(n => g.setNode(n.id, {
      width: n.measured?.width ?? 200,
      height: n.measured?.height ?? 90,
    }))
    localEdgesRef.current.forEach(e => {
      if (g.hasNode(e.source) && g.hasNode(e.target)) g.setEdge(e.source, e.target)
    })
    dagre.layout(g)
    setNodes(nds => nds.map(n => {
      if (!g.hasNode(n.id)) return n
      const p = g.node(n.id)
      return {
        ...n,
        position: {
          x: p.x - (n.measured?.width ?? 200) / 2,
          y: p.y - (n.measured?.height ?? 90) / 2,
        },
      }
    }))
    requestAnimationFrame(() => rfInstanceRef.current?.fitView({ padding: 0.2 }))
  }, [pushHistory, setNodes])

  // ── Atalhos de teclado do canvas ────────────────────────────────
  useEffect(() => {
    if (readonly || !keyboardActive) return
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
      const mod = e.metaKey || e.ctrlKey
      if (!mod) return
      const k = e.key.toLowerCase()
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); return }
      if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); redo(); return }
      // Don't hijack copy/paste while the user has text selected elsewhere.
      if (document.getSelection()?.toString()) return
      if (k === 'c') { copySelection(); return }
      if (k === 'v') { e.preventDefault(); pasteClipboard(); return }
      if (k === 'd') { e.preventDefault(); duplicateSelection() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [readonly, keyboardActive, undo, redo, copySelection, pasteClipboard, duplicateSelection])

  // ── Drop de nó da palette ──────────────────────────────────────
  const onDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
  }, [])

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault()
      if (readonly || !rfInstanceRef.current) return

      const raw = event.dataTransfer.getData('application/archflow-node')
      if (!raw) return

      const nodeInfo = JSON.parse(raw) as {
        type?: string
        componentId: string
        label: string
        category: keyof typeof NODE_CATEGORIES
      }

      const position = rfInstanceRef.current.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      })

      pushHistory('add')
      setNodes(nds => [...nds, buildPaletteNode(nodeInfo, position, `node-${Date.now()}`)])
    },
    [readonly, setNodes, pushHistory]
  )

  // ── Seleção de nó ──────────────────────────────────────────────
  const onNodeClick = useCallback(
    (event: React.MouseEvent, node: Node<FlowNodeData>) => {
      event.stopPropagation()
      selectNode(node.id, node.data)
      onNodeSelect?.(node.id, node.data)
    },
    [onNodeSelect, selectNode]
  )

  const onPaneClick = useCallback(() => {
    setConnectMenu(null)
    clearSelection()
    onNodeSelect?.(null, null)
  }, [clearSelection, onNodeSelect])

  return (
    <EdgeEditContext.Provider value={readonly ? null : editEdge}>
    <div
      ref={wrapperRef}
      style={{ width: '100%', height: '100%', position: 'relative' }}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      {/* Alternativa acessível ao canvas: lista textual navegável por teclado.
          O botão fica acima de tudo; a região em si é sr-only quando fechada. */}
      <button
        type="button"
        className="af-canvas-outline-toggle"
        aria-expanded={outlineOpen}
        aria-controls="af-canvas-outline"
        onClick={() => setOutlineOpen((v) => !v)}
        style={{
          position: 'absolute', top: 12, right: 12, zIndex: 7,
          fontSize: 12, padding: '6px 10px', borderRadius: 8,
          border: '1px solid var(--border2)', background: 'var(--bg2)',
          color: 'var(--text2)', cursor: 'pointer',
        }}
      >
        {t('editor.outline.toggle')}
      </button>
      <div id="af-canvas-outline">
        <CanvasOutline open={outlineOpen} readonly={readonly} />
      </div>

      <ReactFlow
        nodes={nodes.map(n => ({
          ...n,
          data: {
            ...n.data,
            executionStatus: executionState[n.id]?.status ?? 'idle',
            executionMs:     executionState[n.id]?.durationMs,
          },
        }))}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={readonly ? undefined : onNodesChange}
        onEdgesChange={readonly ? undefined : onEdgesChange}
        onConnect={readonly ? undefined : onConnect}
        onConnectEnd={readonly ? undefined : onConnectEnd}
        onNodeDragStart={readonly ? undefined : () => pushHistory('move')}
        onBeforeDelete={readonly ? undefined : async (toDelete) => {
          pushHistory('delete')
          return toDelete
        }}
        onNodeClick={onNodeClick}
        onPaneClick={onPaneClick}
        onInit={instance => {
          // xyflow infla o generic do node no site JSX (props opcionais viram
          // requeridas na inferência); estruturalmente é o mesmo Node<FlowNodeData>.
          rfInstanceRef.current = instance as unknown as ReactFlowInstance<Node<FlowNodeData>, Edge>
        }}
        connectionLineType={ConnectionLineType.SmoothStep}
        defaultEdgeOptions={{
          type: 'flow',
          animated: false,
        }}
        deleteKeyCode={readonly || !keyboardActive ? null : ['Backspace', 'Delete']}
        nodesDraggable={!readonly}
        nodesConnectable={!readonly}
        elementsSelectable={!readonly}
        fitView
        fitViewOptions={{ padding: 0.2 }}
        proOptions={{ hideAttribution: true }}
        style={{ background: 'var(--canvas-bg)' }}
      >
        {showGrid && (
          <>
            {/* Duas camadas: pontos finos a cada 20 px (grade de alinhamento) e
                pontos maiores a cada 100 px (ritmo). Cores em App.css (--canvas-*). */}
            <Background
              id="af-grid-minor"
              variant={BackgroundVariant.Dots}
              gap={20}
              size={1.8}
              color="var(--canvas-dot)"
            />
            <Background
              id="af-grid-major"
              variant={BackgroundVariant.Dots}
              gap={100}
              size={3.2}
              color="var(--canvas-dot-major)"
            />
          </>
        )}

        {!readonly && (
          // O aviso de nós soltos fica aqui, sob a barra (QA8): embaixo ao centro ele dividia o lugar com os avisos
          // persistentes do editor (EDITOR_PERSISTENT_NOTIFICATION_POSITION), e o "Execução impedida" o cobria.
          <Panel position="top-center" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
            <Group
              gap={2}
              p={2}
              style={{
                background: 'var(--color-background-primary)',
                border: '1px solid var(--color-border-secondary)',
                borderRadius: 8,
              }}
            >
              <Tooltip label={t('editor.canvasActions.undo')}>
                <ActionIcon
                  variant="subtle"
                  size="md"
                  disabled={!historyState.canUndo}
                  onClick={undo}
                  aria-label={t('editor.canvasActions.undo')}
                  data-testid="canvas-undo"
                >
                  <IconArrowBackUp size={16} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label={t('editor.canvasActions.redo')}>
                <ActionIcon
                  variant="subtle"
                  size="md"
                  disabled={!historyState.canRedo}
                  onClick={redo}
                  aria-label={t('editor.canvasActions.redo')}
                  data-testid="canvas-redo"
                >
                  <IconArrowForwardUp size={16} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label={t('editor.canvasActions.tidy')}>
                <ActionIcon
                  variant="subtle"
                  size="md"
                  onClick={tidyUp}
                  aria-label={t('editor.canvasActions.tidy')}
                  data-testid="canvas-tidy"
                >
                  <IconLayoutDistributeHorizontal size={16} />
                </ActionIcon>
              </Tooltip>
            </Group>
            <DisconnectedNodesWarning nodes={nodes} edges={edges} />
          </Panel>
        )}

        <Controls
          showInteractive={false}
          style={{
            background: 'var(--color-background-primary)',
            border: '0.5px solid var(--color-border-secondary)',
            borderRadius: 8,
            boxShadow: 'none',
          }}
        />

        {showMinimap && (
          <MiniMap
            nodeColor={minimapNodeColor}
            maskColor="rgba(0,0,0,0.04)"
            style={{
              background: 'var(--color-background-primary)',
              border: '0.5px solid var(--color-border-secondary)',
              borderRadius: 8,
            }}
          />
        )}
      </ReactFlow>

      {connectMenu && (
        <AddNodeMenu
          left={connectMenu.left}
          top={connectMenu.top}
          onPick={addConnectedNode}
          onClose={() => setConnectMenu(null)}
        />
      )}
    </div>
    </EdgeEditContext.Provider>
  )
}

// ── Helpers ──────────────────────────────────────────────────────

function minimapNodeColor(node: Node): string {
  // node.type is the category for regular nodes and the componentId for
  // annotations — resolve both to the shared NODE_CATEGORIES palette so
  // the minimap matches the canvas node colors.
  const type = node.type ?? ''
  const catKey = (type in NODE_CATEGORIES ? type : NODE_TYPE_TO_CATEGORY[type]) as
    keyof typeof NODE_CATEGORIES | undefined
  return NODE_CATEGORIES[catKey ?? 'io'].color
}

/**
 * O ramo padrão de uma aresta nova: o primeiro ainda livre do nó de origem (true/false, os casos do
 * switch). A decisão e o nó que não ramifica não ganham ramo — ver {@link defaultBranch}.
 */
function defaultEdgeData(sourceId: string, nodes: Node[], edges: Edge[]): { isErrorPath: boolean; branch?: string } {
  const source = nodes.find(n => n.id === sourceId)
  const data = source?.data as FlowNodeData | undefined
  const branch = defaultBranch(String(data?.nodeType ?? ''), data?.config, edges.filter(e => e.source === sourceId)
    .map(e => (e.data as { branch?: string } | undefined)?.branch))
  return branch ? { isErrorPath: false, branch } : { isErrorPath: false }
}

/**
 * Uma edição nos casos do switch {@code nodeId}, como chega do painel: tecla a tecla.
 *
 * <p>RCHFLW-147 — a aresta acompanha o caso renomeado. Mas o painel entrega cada tecla, e inserir um caso novo acima
 * de outro ("troca" + Enter no começo de "arrependimento") passa por "tarrependimento", "trarrependimento"... — cada
 * um parece o rename de uma posição — antes do Enter dividir a linha. Seguir só o rename deixava a aresta em
 * "trocaarrependimento", que caso nenhum declara: uma aresta que o usuário nem tocou ficava vermelha e a execução era
 * barrada. Por isso a aresta que acompanhou guarda em {@code origins} o ramo de antes do primeiro acompanhamento, e
 * quando uma edição seguinte a deixa num ramo que o nó não declara mais, ela volta para esse ramo — que é o que o
 * usuário ligou. Se o original também não existe mais, a aresta fica nele, marcada como ramo não declarado, em vez de
 * num pedaço de digitação.</p>
 *
 * <p>Muta {@code origins} e registra em {@code patch} o ramo novo de cada aresta mudada; devolve as arestas.</p>
 */
function followCaseEdit(
  edges: Edge[],
  nodeId: string,
  before: Record<string, unknown> | undefined,
  after: Record<string, unknown> | undefined,
  origins: Map<string, string>,
  patch: Map<string, string>,
): Edge[] {
  const rename = renamedCase(before, after)
  const declared = new Set(branchOptions('switch', after))
  return edges.map(e => {
    if (e.source !== nodeId) return e
    const branch = (e.data as { branch?: string } | undefined)?.branch?.trim()
    if (!branch) return e
    let to: string | undefined
    if (rename && branch === rename.from) {
      if (!origins.has(e.id)) origins.set(e.id, branch)
      to = rename.to
    } else if (origins.has(e.id) && !declared.has(branch)) {
      to = origins.get(e.id)
      origins.delete(e.id)
    }
    if (to === undefined || to === branch) return e
    patch.set(e.id, to)
    return { ...e, data: { ...e.data, branch: to } }
  })
}

/**
 * As arestas do nó {@code nodeId} no ramo {@code from} passam para {@code to} (o caso renomeado, ver renamedCase).
 * Só as do nó e só esse ramo; a aresta com condição escrita à mão também, porque o ramo dela continua sendo o que
 * o seletor mostra e o que vale se a condição for apagada.
 */
function followCaseRename(edges: Edge[], nodeId: string, rename: { from: string; to: string }): Edge[] {
  return edges.map(e => {
    const data = e.data as { branch?: string } | undefined
    if (e.source !== nodeId || data?.branch?.trim() !== rename.from) return e
    return { ...e, data: { ...e.data, branch: rename.to } }
  })
}

function workflowToNodes(wf: WorkflowData): Node<FlowNodeData>[] {
  return wf.steps.map(step => {
    const isAnnotation = step.category === 'annotation'
    return {
      id:       step.id,
      // Same routing as in onDrop: annotations use their componentId
      // as the React Flow type; everything else uses the category.
      type:     isAnnotation ? step.componentId : step.category,
      position: step.position,
      data: {
        label:       step.label,
        componentId: step.componentId,
        nodeType:    step.type,
        status:      'idle',
        config:      step.config ?? {},
      },
    }
  })
}

function workflowToEdges(wf: WorkflowData): Edge[] {
  return wf.connections.map(conn => ({
    id:     conn.id,
    source: conn.sourceId,
    target: conn.targetId,
    type:   'flow',
    data:   {
      isErrorPath: conn.isErrorPath,
      ...(conn.condition ? { condition: conn.condition } : {}),
      ...(conn.branch ? { branch: conn.branch } : {}),
    },
  }))
}
