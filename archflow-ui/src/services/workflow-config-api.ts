/**
 * Client for /api/workflow/* read-only metadata endpoints consumed by
 * the visual workflow editor (PropertyPanel dropdowns). Mirrors the
 * Java `WorkflowConfigController` contract.
 */

const API_BASE = import.meta.env.VITE_API_BASE || '/api'

function getHeaders(): Record<string, string> {
  const token = sessionStorage.getItem('archflow_token')
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  const impersonating = sessionStorage.getItem('archflow_impersonate_tenant')
  if (impersonating) headers['X-Impersonate-Tenant'] = impersonating
  return headers
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, { method: 'GET', headers: getHeaders() })
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
  return res.json() as Promise<T>
}

// ── Types (mirror the backend DTOs) ─────────────────────────────

export interface ProviderModel {
  id:             string
  name:           string
  /** 0 = desconhecido (id do catálogo que o código do servidor não conhece). */
  contextWindow:  number
  /** 0 = desconhecido. */
  maxTemperature: number
}

export interface ProviderInfo {
  id:                string
  displayName:       string
  requiresApiKey:    boolean
  supportsStreaming: boolean
  group:             'Cloud' | 'Local'
  /** Catálogo ativo da plataforma ∩ modelos permitidos do tenant (RCHFLW-79). */
  models:            ProviderModel[]
  /**
   * `false` quando o tenant tem restrição de modelos: só a lista vale (a execução recusa o resto).
   * Ausente (servidor antigo, fallback offline) = id livre permitido.
   */
  allowCustomModel?: boolean
  /** O provider do `archflow.llm.provider` — o que um nó sem provider (e sem padrão no fluxo) herda. */
  platformDefault?:  boolean
  /**
   * O `archflow.llm.model`, só no provider da plataforma: o modelo que um nó sem modelo herda quando o
   * fluxo não diz um. Ausente/nulo = o servidor não informou (não se sabe o que se herda).
   */
  defaultModel?:     string | null
}

export interface AgentPatternInfo {
  id:          string
  label:       string
  description: string
}

export interface PersonaInfo {
  id:          string
  label:       string
  description: string
  promptId:    string
}

export interface GovernanceProfileInfo {
  id:                   string
  name:                 string
  systemPrompt:         string
  enabledTools:         string[]
  disabledTools:        string[]
  escalationThreshold:  number
  maxToolExecutions:    number
  customInstructions:   string
}

export interface McpServerInfo {
  name:      string
  // 'http': os servidores de archflow.mcp.servers.<ref>, que vêm só com o nome (RCHFLW-267).
  transport: 'stdio' | 'sse' | 'http'
  command:   string | null
  url:       string | null
  toolCount: number
}

export interface McpServerToolInfo {
  name:        string
  description: string
  inputSchema: Record<string, unknown> | null
}

// ── Service ─────────────────────────────────────────────────────

export const workflowConfigApi = {
  getProviders:          (): Promise<ProviderInfo[]>          => getJson('/workflow/providers'),
  getAgentPatterns:      (): Promise<AgentPatternInfo[]>      => getJson('/workflow/agent-patterns'),
  getPersonas:           (): Promise<PersonaInfo[]>           => getJson('/workflow/personas'),
  getGovernanceProfiles: (): Promise<GovernanceProfileInfo[]> => getJson('/workflow/governance-profiles'),
  getMcpServers:         (): Promise<McpServerInfo[]>         => getJson('/workflow/mcp-servers'),
  /**
   * As ferramentas de um servidor da lista acima, para o nó "MCP tool" (RCHFLW-267). Conecta no servidor, por isso
   * pede workflow:update — quem configura o nó; a inspeção de /api/admin/mcp é só do ADMIN (RCHFLW-233).
   */
  getMcpServerTools:     (name: string): Promise<McpServerToolInfo[]> =>
    getJson(`/workflow/mcp-servers/${encodeURIComponent(name)}/tools`),
}
