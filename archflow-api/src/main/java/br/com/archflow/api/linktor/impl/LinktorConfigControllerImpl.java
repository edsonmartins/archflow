package br.com.archflow.api.linktor.impl;

import br.com.archflow.api.config.TenantContext;
import br.com.archflow.api.linktor.LinktorConfigController;
import br.com.archflow.api.linktor.dto.LinktorConfigDto;
import br.com.archflow.langchain4j.mcp.McpClient;
import br.com.archflow.langchain4j.mcp.client.StdioMcpClient;
import br.com.archflow.langchain4j.mcp.transport.McpCommandPolicy;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Consumer;
import java.util.function.Supplier;

/**
 * Default in-memory implementation, scoped per tenant. Each tenant
 * holds its own Linktor credentials so no tenant can read or overwrite
 * another's API key by mutating the shared bean.
 *
 * <p>Client construction logic mirrors Linktor MCP server's own config:
 * the stdio process is launched with {@code LINKTOR_API_URL},
 * {@code LINKTOR_API_KEY} and {@code LINKTOR_ACCESS_TOKEN} environment
 * variables — credentials are never placed on the command line.
 *
 * <p>Em memória de propósito: o que se salva pela tela some no restart e cada tenant volta ao
 * {@code initial} (as propriedades {@code archflow.linktor.*}). O mapa é desta JVM, então com várias réplicas
 * o Salvar só chega à que atendeu o PUT. A chave e o token são segredos e o projeto
 * não tem cifragem em repouso, então não vão para o banco; o permanente é a variável de ambiente, e a tela
 * Administração › Linktor diz isso ao operador (RCHFLW-114).
 */
public class LinktorConfigControllerImpl implements LinktorConfigController {

    public static final String SERVER_NAME = "linktor";

    private final LinktorConfigDto initial;
    private final Map<String, LinktorConfigDto> byTenant = new ConcurrentHashMap<>();
    private final List<Consumer<String>> ouvintes = new CopyOnWriteArrayList<>();

    public LinktorConfigControllerImpl(LinktorConfigDto initial) {
        this.initial = initial;
    }

    @Override
    public LinktorConfigDto get() {
        return resolve(TenantContext.currentTenantId()).withMaskedSecrets();
    }

    /**
     * Server-side accessor that returns the unmasked config for the
     * current request's tenant. Consumed by internal components (HTTP
     * client, MCP supplier) that need the real credentials; never
     * exposed through HTTP.
     */
    public LinktorConfigDto rawSnapshot() {
        return rawSnapshot(TenantContext.currentTenantId());
    }

    /**
     * Como {@link #rawSnapshot()}, para um tenant explícito. Quem roda fora de uma requisição — o motor
     * publicando a resposta de um fluxo — não tem de onde o {@link TenantContext} tirar o tenant, e leria
     * a configuração do tenant padrão em vez da do dono da execução.
     */
    public LinktorConfigDto rawSnapshot(String tenantId) {
        return resolve(tenantId);
    }

    @Override
    public LinktorConfigDto update(LinktorConfigDto incoming) {
        // Falha no momento do save (não na execução do fluxo): se o comando
        // MCP cair fora da allow-list, o StdioClientTransport rejeitaria mais
        // tarde com SecurityException e o fluxo morreria em runtime sem o
        // operador saber por quê.
        // Também com a integração desligada (QA8 OB-18): o comando proibido era guardado e só recusado ao religar.
        if (incoming.mcpCommand() != null && !incoming.mcpCommand().isBlank()) {
            String[] argv = incoming.mcpCommand().trim().split("\\s+");
            try {
                McpCommandPolicy.validateCommand(argv);
            } catch (SecurityException e) {
                // Aqui o comando é entrada do operador num formulário, não uma tentativa de execução:
                // é erro de validação (400, frase legível, que já nomeia os launchers permitidos e
                // ARCHFLOW_MCP_ALLOWED_COMMANDS), não falha do servidor. Sem a tradução, a
                // SecurityException não tem handler e virava 500 (RCHFLW-69). Traduzida só neste ponto:
                // um handler global de SecurityException mudaria o status de outros endpoints.
                throw new IllegalArgumentException(e.getMessage(), e);
            }
        }
        // Gravada sem os espaços das pontas, a mesma forma que a validação confere: "http://h/api/v1 " (colada
        // com espaço no fim) passava na validação e era gravada como veio, e o Inbox montava
        // "http://h/api/v1 /conversations" e mostrava "Illegal character in path…" (RCHFLW-282).
        String urlBase = incoming.apiBaseUrl() == null ? null : incoming.apiBaseUrl().trim();
        validarUrlBase(incoming.enabled(), urlBase);
        String tenantId = TenantContext.currentTenantId();
        LinktorConfigDto[] anterior = new LinktorConfigDto[1];
        LinktorConfigDto next = byTenant.compute(tenantId, (k, prev) -> {
            LinktorConfigDto previous = prev != null ? prev : initial;
            anterior[0] = previous;
            String apiKey      = preserveIfMasked(incoming.apiKey(),      previous.apiKey());
            String accessToken = preserveIfMasked(incoming.accessToken(), previous.accessToken());
            return new LinktorConfigDto(
                    incoming.enabled(),
                    urlBase,
                    apiKey,
                    accessToken,
                    incoming.mcpCommand(),
                    incoming.timeoutSeconds());
        });
        // Fora do compute: o ouvinte (a inspeção MCP) fecha o processo antigo, e isso não roda com o mapa travado.
        if (!next.equals(anterior[0])) {
            ouvintes.forEach(ouvinte -> ouvinte.accept(tenantId));
        }
        return next.withMaskedSecrets();
    }

    @Override
    public void aoMudarConfiguracao(Consumer<String> ouvinte) {
        ouvintes.add(Objects.requireNonNull(ouvinte, "ouvinte"));
    }

    @Override
    public Supplier<McpClient> clientSupplier() {
        // Captured at supplier creation time — the MCP inspection
        // registry invokes the supplier from request scope, so reading
        // the tenant id via TenantContext on each invocation works.
        return () -> {
            LinktorConfigDto c = resolve(TenantContext.currentTenantId());
            if (!c.enabled() || c.mcpCommand() == null || c.mcpCommand().isBlank()) {
                return null;
            }
            String[] argv = c.mcpCommand().trim().split("\\s+");
            StdioMcpClient client = new StdioMcpClient(argv);
            Map<String, String> env = new LinkedHashMap<>();
            if (c.apiBaseUrl()  != null && !c.apiBaseUrl().isBlank())  env.put("LINKTOR_API_URL",      c.apiBaseUrl());
            if (c.apiKey()      != null && !c.apiKey().isBlank())      env.put("LINKTOR_API_KEY",      c.apiKey());
            if (c.accessToken() != null && !c.accessToken().isBlank()) env.put("LINKTOR_ACCESS_TOKEN", c.accessToken());
            env.put("LINKTOR_TIMEOUT", String.valueOf(c.timeoutSeconds() * 1000));
            client.getTransport().setEnvironment(env);
            return client;
        };
    }

    private LinktorConfigDto resolve(String tenantId) {
        return byTenant.computeIfAbsent(tenantId, k -> initial);
    }

    /**
     * O segredo que fica depois do PUT. A máscara que o GET devolveu, ou o campo ausente ({@code null}, um
     * cliente que só mexe nos outros campos), mantêm o guardado. Em branco remove (RCHFLW-193): antes o
     * vazio também mantinha, e uma chave salva só saía com um restart — apagar o campo na tela e salvar
     * devolvia a mesma máscara.
     */
    private static String preserveIfMasked(String incoming, String previous) {
        if (incoming == null) return previous;
        if (incoming.isBlank()) return "";
        // Sem os espaços das pontas, como a URL base: a chave colada com uma quebra de linha no fim não é outra
        // chave, e o cabeçalho HTTP não a aceitaria (reteste QA10).
        String valor = incoming.trim();
        // A máscara também é conferida como veio: o segredo inicial sai cru das propriedades, e com espaço nas pontas
        // a máscara do GET o leva junto — aparada, deixava de ser a máscara e virava a chave gravada (revisão QA10 do
        // RCHFLW-255).
        if (LinktorConfigDto.isMaskOf(incoming, previous) || LinktorConfigDto.isMaskOf(valor, previous)) {
            return previous;
        }
        return valor;
    }

    /**
     * A URL base do Linktor (QA8 OB-17/18): "localhost:8081/api/v1" (sem esquema), com espaço ou com 2000 caracteres
     * era gravada sem aviso e só falhava no Inbox, com "invalid URI scheme localhost" ou um 500. Ligada, a integração
     * exige http(s)://host; desligada, uma URL vazia é aceita (é o "ainda não configurei").
     */
    static void validarUrlBase(boolean ligada, String url) {
        if (url == null || url.isBlank()) {
            if (ligada) {
                throw new IllegalArgumentException("Linktor base URL is required when the integration is enabled");
            }
            return;
        }
        String valor = url.trim();
        if (valor.length() > 2048) {
            throw new IllegalArgumentException("Linktor base URL is too long (max 2048 characters)");
        }
        try {
            java.net.URI uri = new java.net.URI(valor);
            String esquema = uri.getScheme();
            if (esquema == null || !(esquema.equalsIgnoreCase("http") || esquema.equalsIgnoreCase("https"))
                    || uri.getHost() == null) {
                throw new IllegalArgumentException("Linktor base URL must be http(s)://host[:port]/path: " + valor);
            }
        } catch (java.net.URISyntaxException e) {
            throw new IllegalArgumentException("Linktor base URL is not a valid URL: " + valor, e);
        }
    }
}
