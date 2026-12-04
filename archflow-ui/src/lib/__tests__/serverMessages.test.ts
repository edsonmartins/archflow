/** RCHFLW-266: recusas do servidor em inglês nas telas em português. */
import { describe, it, expect } from 'vitest'
import { traduzirRecusa, mensagemTraduzida } from '../serverMessages'
import ptBR from '../../i18n/locales/pt-BR.json'
import en from '../../i18n/locales/en.json'

const t = (k: string, o?: Record<string, unknown>) => `${k}${o && Object.keys(o).length ? JSON.stringify(o) : ''}`

describe('traduzirRecusa', () => {
  it('as frases conhecidas viram chaves, com os valores', () => {
    expect(traduzirRecusa('Tenant not found: nao-existe', t)).toBe('serverErrors.tenantNotFound{"id":"nao-existe"}')
    expect(traduzirRecusa('The default tenant (default) cannot be suspended', t))
      .toBe('serverErrors.defaultNotSuspendable{"id":"default"}')
    expect(traduzirRecusa('Administration endpoints require the ADMIN role', t)).toBe('serverErrors.adminOnly')
    expect(traduzirRecusa('This action requires the permission workflow:execute, which the current roles [VIEWER] '
      + 'do not grant', t)).toBe('serverErrors.requiresPermission{"permission":"workflow:execute"}')
    expect(traduzirRecusa('Authentication is temporarily unavailable', t)).toBe('serverErrors.authUnavailable')
  })

  it('RCHFLW-248: modelo desligado na Configuração global, mesmo embrulhado na falha do passo', () => {
    const recusa = "[LLM-MODELO] Model 'openai/gpt-6-luna' (provider 'openrouter') was disabled by the platform "
      + 'administrator (global configuration) and cannot run for any tenant. Choose another model in the node or '
      + 'in the flow default.'
    expect(traduzirRecusa(recusa, t)).toBe('serverErrors.modelDisabled{"model":"openai/gpt-6-luna"}')
    expect(traduzirRecusa('Step s1 failed: ' + recusa, t)).toBe('serverErrors.modelDisabled{"model":"openai/gpt-6-luna"}')
  })

  it('QA8: comando MCP fora da allow-list, com o nome e os permitidos, também embrulhado na inspeção', () => {
    const recusa = "MCP command 'linktor-mcp' is not on the allow-list. Permitted: [npx, node]. "
      + "Configure via -Darchflow.mcp.allowed-commands or ARCHFLOW_MCP_ALLOWED_COMMANDS "
      + "(comma-separated; '*' disables the check)."
    const esperado = 'serverErrors.mcpCommandNotAllowed{"command":"linktor-mcp","allowed":"npx, node"}'
    expect(traduzirRecusa(recusa, t)).toBe(esperado)
    expect(traduzirRecusa('connect/initialize failed: ' + recusa, t)).toBe(esperado)
    expect(traduzirRecusa("Environment variable 'NODE_OPTIONS' is not allowed for MCP subprocesses (it can inject "
      + 'code into the spawned server)', t)).toBe('serverErrors.mcpEnvNotAllowed{"variable":"NODE_OPTIONS"}')
  })

  it('RCHFLW-274: tenant criado pela API sem Setor', () => {
    expect(traduzirRecusa('sector is required', t)).toBe('serverErrors.sectorRequired')
  })

  it('RCHFLW-277: id do tenant padrão recusado na criação; a suspensão de "default" já tem a frase', () => {
    expect(traduzirRecusa("tenantId 'default' is reserved for the platform's default tenant", t))
      .toBe('serverErrors.tenantIdReserved{"id":"default"}')
    expect(traduzirRecusa("tenantId '__default__' is reserved for the platform's default tenant", t))
      .toBe('serverErrors.tenantIdReserved{"id":"__default__"}')
  })

  it('RCHFLW-282: recusas da URL base do Linktor, com a URL e o limite', () => {
    expect(traduzirRecusa('Linktor base URL must be http(s)://host[:port]/path: localhost:8081/api/v1', t))
      .toBe('serverErrors.linktorUrlScheme{"url":"localhost:8081/api/v1"}')
    expect(traduzirRecusa('Linktor base URL is not a valid URL: http://exemplo com espaço/api/v1', t))
      .toBe('serverErrors.linktorUrlInvalid{"url":"http://exemplo com espaço/api/v1"}')
    expect(traduzirRecusa('Linktor base URL is too long (max 2048 characters)', t))
      .toBe('serverErrors.linktorUrlTooLong{"max":"2048"}')
    expect(traduzirRecusa('Linktor base URL is required when the integration is enabled', t))
      .toBe('serverErrors.linktorUrlRequired')
  })

  it('o resto segue como veio; sem frase, o fallback', () => {
    expect(traduzirRecusa('disk full', t)).toBe('disk full')
    expect(mensagemTraduzida({}, t, 'falhou')).toBe('falhou')
  })

  it('toda chave existe no pt-BR e no en', () => {
    for (const k of ['tenantNotFound', 'defaultNotSuspendable', 'tenantIdRequired', 'tenantSuspended', 'adminOnly',
      'requiresPermission', 'authUnavailable', 'modelDisabled', 'mcpCommandNotAllowed', 'mcpEnvNotAllowed',
      'mcpCommandEmpty', 'sectorRequired', 'tenantIdReserved', 'linktorUrlRequired', 'linktorUrlTooLong',
      'linktorUrlScheme', 'linktorUrlInvalid', 'metricsPlatformOnly']) {
      expect((ptBR as any).serverErrors[k], k).toBeTruthy()
      expect((en as any).serverErrors[k], `en ${k}`).toBeTruthy()
    }
  })
})
