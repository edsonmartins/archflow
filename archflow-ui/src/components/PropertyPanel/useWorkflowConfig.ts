import { useEffect, useState } from 'react'
import {
  workflowConfigApi,
  type AgentPatternInfo,
  type GovernanceProfileInfo,
  type McpServerInfo,
  type PersonaInfo,
  type ProviderInfo,
} from '../../services/workflow-config-api'
import { useTenantStore } from '../../stores/useTenantStore'

/**
 * Fallback provider catalog used while the API call is in flight or
 * when the endpoint is unreachable (e.g. offline dev, tests). Mirrors
 * a subset of the backend LLMProvider enum so the editor never shows
 * an empty dropdown — users can still work without a live backend.
 */
const FALLBACK_PROVIDERS: ProviderInfo[] = [
  {
    id: 'anthropic', displayName: 'Anthropic', requiresApiKey: true, supportsStreaming: true, group: 'Cloud',
    models: [
      { id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6', contextWindow: 200000, maxTemperature: 1.0 },
      { id: 'claude-opus-4-6',   name: 'Claude Opus 4.6',   contextWindow: 200000, maxTemperature: 1.0 },
    ],
  },
  {
    id: 'openai', displayName: 'OpenAI', requiresApiKey: true, supportsStreaming: true, group: 'Cloud',
    models: [
      { id: 'gpt-4o',      name: 'GPT-4o',      contextWindow: 128000, maxTemperature: 2.0 },
      { id: 'gpt-4o-mini', name: 'GPT-4o Mini', contextWindow: 128000, maxTemperature: 2.0 },
    ],
  },
  {
    id: 'ollama', displayName: 'Ollama (local)', requiresApiKey: false, supportsStreaming: true, group: 'Local',
    models: [
      { id: 'llama3.3', name: 'Llama 3.3', contextWindow: 128000, maxTemperature: 2.0 },
    ],
  },
]

const FALLBACK_PATTERNS: AgentPatternInfo[] = [
  { id: 'react',            label: 'ReAct (Reason + Act)',                    description: 'Iterative thought-action-observation loop. Best for multi-step tool use.' },
  { id: 'plan-execute',     label: 'Plan and Execute',                        description: 'Separates planning from execution. Cost-efficient for complex tasks.' },
  { id: 'rewoo',            label: 'ReWOO (Reasoning Without Observation)',   description: 'Plans all tool calls upfront. ~82% fewer tokens than ReAct.' },
  { id: 'chain-of-thought', label: 'Chain of Thought',                        description: 'Multiple reasoning paths with majority vote. Best for analytical tasks.' },
]

// Module-level cache so every PropertyPanel instance reuses the result.
let providersCache: Promise<ProviderInfo[]> | null = null
let providersAt = 0
let patternsCache: Promise<AgentPatternInfo[]> | null = null
let personasCache: Promise<PersonaInfo[]> | null = null
let governanceCache: Promise<GovernanceProfileInfo[]> | null = null
let mcpServersCache: Promise<McpServerInfo[]> | null = null

/**
 * Quanto a lista de modelos vale. Ela muda fora do editor (o superadmin desliga um modelo em /admin/global, o admin
 * troca os "Modelos permitidos" do tenant) e antes ficava no cache até recarregar a página (QA8 RCHFLW-254). Abrir o
 * editor de novo depois desse prazo busca outra vez; dentro dele, os painéis do mesmo editor reaproveitam a lista.
 */
export const PROVIDERS_TTL_MS = 10_000

export function fetchProviders(now: number = Date.now()): Promise<ProviderInfo[]> {
  if (!providersCache || now - providersAt > PROVIDERS_TTL_MS) {
    providersAt = now
    const pending: Promise<ProviderInfo[]> = workflowConfigApi.getProviders().catch(() => {
      // A lista de reserva serve a esta tela, mas não fica guardada: a próxima abertura tenta o servidor de novo.
      if (providersCache === pending) providersCache = null
      return FALLBACK_PROVIDERS
    })
    providersCache = pending
  }
  return providersCache
}
function fetchPatterns(): Promise<AgentPatternInfo[]> {
  if (!patternsCache) {
    patternsCache = workflowConfigApi.getAgentPatterns().catch(() => FALLBACK_PATTERNS)
  }
  return patternsCache
}
function fetchPersonas(): Promise<PersonaInfo[]> {
  if (!personasCache) {
    personasCache = workflowConfigApi.getPersonas().catch(() => [])
  }
  return personasCache
}
function fetchGovernance(): Promise<GovernanceProfileInfo[]> {
  if (!governanceCache) {
    governanceCache = workflowConfigApi.getGovernanceProfiles().catch(() => [])
  }
  return governanceCache
}
function fetchMcpServers(): Promise<McpServerInfo[]> {
  if (!mcpServersCache) {
    mcpServersCache = workflowConfigApi.getMcpServers().catch(() => [])
  }
  return mcpServersCache
}

/** Resets the module cache. Useful for tests and dev hot-reload. */
export function resetWorkflowConfigCache() {
  providersCache = null
  providersAt = 0
  patternsCache = null
  personasCache = null
  governanceCache = null
  mcpServersCache = null
}

// O catálogo depende do tenant (modelos permitidos de cada um — RCHFLW-79): ao entrar ou sair da
// impersonação pela própria interface, o cache montado com o tenant anterior mostraria os modelos dele
// até recarregar a página. O próximo painel aberto busca de novo, já com o X-Impersonate-Tenant novo.
useTenantStore.subscribe((state, prev) => {
  if (state.impersonating?.id !== prev.impersonating?.id) resetWorkflowConfigCache()
})

export interface WorkflowConfigData {
  providers:   ProviderInfo[]
  patterns:    AgentPatternInfo[]
  personas:    PersonaInfo[]
  governance:  GovernanceProfileInfo[]
  mcpServers:  McpServerInfo[]
  loading:     boolean
}

/**
 * Hook used by PropertyPanel to fetch all editor metadata in one go.
 * Returns fallback data until the requests resolve so the dropdowns
 * never render empty.
 */
export function useWorkflowConfig(): WorkflowConfigData {
  const [providers,  setProviders]  = useState<ProviderInfo[]>(FALLBACK_PROVIDERS)
  const [patterns,   setPatterns]   = useState<AgentPatternInfo[]>(FALLBACK_PATTERNS)
  const [personas,   setPersonas]   = useState<PersonaInfo[]>([])
  const [governance, setGovernance] = useState<GovernanceProfileInfo[]>([])
  const [mcpServers, setMcpServers] = useState<McpServerInfo[]>([])
  const [loading,    setLoading]    = useState(true)

  useEffect(() => {
    let cancelled = false
    Promise.all([
      fetchProviders(),
      fetchPatterns(),
      fetchPersonas(),
      fetchGovernance(),
      fetchMcpServers(),
    ]).then(([ps, ap, pe, go, mc]) => {
      if (cancelled) return
      setProviders(ps.length > 0 ? ps : FALLBACK_PROVIDERS)
      setPatterns(ap.length > 0 ? ap : FALLBACK_PATTERNS)
      setPersonas(pe)
      setGovernance(go)
      setMcpServers(mc)
      setLoading(false)
    })
    return () => { cancelled = true }
  }, [])

  return { providers, patterns, personas, governance, mcpServers, loading }
}
