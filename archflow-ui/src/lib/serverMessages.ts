/**
 * As recusas do servidor que chegam em inglês às telas em português (RCHFLW-266, sobra do RCHFLW-213): o backend
 * responde a frase pronta para clientes de API, e as telas de tenants, do workspace e do laboratório a mostravam
 * como veio. Aqui as frases conhecidas viram a do idioma da UI; qualquer outra segue como chegou.
 */
type Traduzir = (chave: string, opcoes?: Record<string, unknown>) => string

const REGRAS: { padrao: RegExp; chave: string; campos?: string[] }[] = [
    { padrao: /^Tenant not found: (.+)$/, chave: 'serverErrors.tenantNotFound', campos: ['id'] },
    { padrao: /^The default tenant \((.+)\) cannot be suspended$/, chave: 'serverErrors.defaultNotSuspendable',
      campos: ['id'] },
    { padrao: /^tenantId is required$/, chave: 'serverErrors.tenantIdRequired' },
    // Criação de tenant pela API sem Setor (RCHFLW-274): a tela já exige, mas a recusa do servidor chega aqui também.
    { padrao: /^sector is required$/, chave: 'serverErrors.sectorRequired' },
    // Os ids do tenant padrão ('default' e '__default__') não se cadastram (RCHFLW-277).
    { padrao: /^tenantId '(.+)' is reserved for the platform's default tenant$/, chave: 'serverErrors.tenantIdReserved',
      campos: ['id'] },
    { padrao: /^Tenant (.+) is suspended$/, chave: 'serverErrors.tenantSuspended', campos: ['id'] },
    { padrao: /^Administration endpoints require the ADMIN role$/, chave: 'serverErrors.adminOnly' },
    // O snapshot de métricas soma todos os tenants e é só do admin da plataforma (TenantScope.requirePlatformWide); o
    // ADMIN de um tenant cliente via a recusa em inglês na aba Métricas (RCHFLW-291).
    { padrao: /^The metrics snapshot aggregates all tenants and requires the ADMIN role$/,
      chave: 'serverErrors.metricsPlatformOnly' },
    // O 503 do login com o banco de usuários fora (JwtAuthenticationFilter).
    { padrao: /^Authentication is temporarily unavailable/, chave: 'serverErrors.authUnavailable' },
    { padrao: /^This action requires the permission (\S+), which the current roles/, chave:
        'serverErrors.requiresPermission', campos: ['permission'] },
    // Execução de um nó cujo modelo foi desligado em /admin/global (RCHFLW-248). Sem âncora: chega com o
    // prefixo [LLM-MODELO] e, às vezes, embrulhada na falha do passo.
    { padrao: /Model '([^']+)' \(provider '[^']*'\) was disabled by the platform administrator/, chave:
        'serverErrors.modelDisabled', campos: ['model'] },
    // Comando MCP fora da allow-list (McpCommandPolicy): no save do Linktor e, embrulhada em "connect/initialize
    // failed", na inspeção de /admin/mcp. Sem âncora pelo mesmo motivo.
    { padrao: /MCP command '([^']*)' is not on the allow-list\. Permitted: \[([^\]]*)\]/, chave:
        'serverErrors.mcpCommandNotAllowed', campos: ['command', 'allowed'] },
    { padrao: /Environment variable '([^']*)' is not allowed for MCP subprocesses/, chave:
        'serverErrors.mcpEnvNotAllowed', campos: ['variable'] },
    { padrao: /MCP command executable is empty/, chave: 'serverErrors.mcpCommandEmpty' },
    // As recusas da URL base no save do Linktor (LinktorConfigControllerImpl.validarUrlBase) chegavam em inglês no
    // toast (RCHFLW-282).
    { padrao: /^Linktor base URL is required when the integration is enabled$/,
      chave: 'serverErrors.linktorUrlRequired' },
    { padrao: /^Linktor base URL is too long \(max (\d+) characters\)$/, chave: 'serverErrors.linktorUrlTooLong',
      campos: ['max'] },
    { padrao: /^Linktor base URL must be http\(s\):\/\/host\[:port\]\/path: ([\s\S]*)$/,
      chave: 'serverErrors.linktorUrlScheme', campos: ['url'] },
    { padrao: /^Linktor base URL is not a valid URL: ([\s\S]*)$/, chave: 'serverErrors.linktorUrlInvalid',
      campos: ['url'] },
]

export function traduzirRecusa(mensagem: string, t: Traduzir): string {
    const texto = mensagem.trim()
    for (const regra of REGRAS) {
        const m = regra.padrao.exec(texto)
        if (!m) continue
        const opcoes = Object.fromEntries((regra.campos ?? []).map((campo, i) => [campo, m[i + 1]]))
        return t(regra.chave, opcoes)
    }
    return mensagem
}

/** A frase de um erro qualquer, traduzida quando é uma recusa conhecida; sem frase, o `fallback`. */
export function mensagemTraduzida(erro: unknown, t: Traduzir, fallback: string): string {
    if (erro instanceof Error && erro.message) return traduzirRecusa(erro.message, t)
    return fallback
}
