package br.com.archflow.api.config;

import br.com.archflow.api.agent.mcp.McpAgentHost;
import br.com.archflow.api.agent.mcp.McpAgentRunner;
import br.com.archflow.api.linktor.dto.LinktorConfigDto;
import br.com.archflow.api.linktor.impl.LinktorConfigControllerImpl;
import br.com.archflow.api.mcp.McpInspectionController;
import br.com.archflow.api.mcp.dto.McpInspectionDtos.McpServerIntrospectionDto;
import br.com.archflow.api.mcp.dto.McpInspectionDtos.McpToolDto;
import br.com.archflow.langchain4j.mcp.McpClient;
import br.com.archflow.langchain4j.mcp.McpModel;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Supplier;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * O processo do Linktor que a inspeção MCP sobe é do tenant de quem olha (RCHFLW-267).
 *
 * <p>A configuração do Linktor é por tenant, e o processo sobe com o comando e a chave do tenant da requisição. Mas a
 * inspeção o guardava só pelo nome ("linktor"): o processo subido para o primeiro tenant atendia todos os outros, com
 * a chave dele, e uma chave ou um comando novos salvos em /admin/linktor nunca chegavam a ele. Já valia para o ADMIN
 * em /api/admin/mcp; a rota do editor ({@code /api/workflow/mcp-servers/{nome}/tools}) levou isso ao DESIGNER de
 * qualquer tenant.</p>
 *
 * <p>O teste monta a inspeção pelo próprio bean, com o {@link LinktorConfigControllerImpl} de verdade: só o client é
 * falso — um processo de verdade não sobe num teste —, e cada um diz a chave com que foi criado no nome da ferramenta
 * que lista.</p>
 */
@DisplayName("Inspeção MCP: o processo do Linktor é um por tenant (RCHFLW-267)")
class LinktorNaInspecaoPorTenantTest {

    private static final LinktorConfigDto INICIAL =
            new LinktorConfigDto(false, "http://linktor.local/api/v1", "", "", "", 30);

    /** Os clients que a inspeção pediu, na ordem. */
    private final List<ClientFalso> criados = new CopyOnWriteArrayList<>();

    /** O {@link LinktorConfigControllerImpl} de verdade; só o client que ele entrega é falso. */
    private final LinktorConfigControllerImpl linktor = new LinktorConfigControllerImpl(INICIAL) {
        @Override
        public Supplier<McpClient> clientSupplier() {
            return () -> {
                LinktorConfigDto cfg = rawSnapshot();
                if (!cfg.enabled()) {
                    return null;
                }
                ClientFalso client = new ClientFalso(cfg.apiKey());
                criados.add(client);
                return client;
            };
        }
    };

    @AfterEach
    void limpa() {
        RequestContextHolder.resetRequestAttributes();
    }

    /** Uma requisição cujo tenant o ImpersonationFilter já resolveu. */
    private static void comoTenant(String tenant) {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setAttribute(ImpersonationFilter.ATTR_TENANT_ID, tenant);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
    }

    private void salva(String tenant, String chave) {
        comoTenant(tenant);
        linktor.update(new LinktorConfigDto(true, "http://linktor.local/api/v1", chave, "", "node linktor-mcp", 30));
    }

    @SuppressWarnings("unchecked")
    private McpInspectionController inspecao(McpAgentHost host) {
        ObjectProvider<McpAgentHost> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(host);
        return new ArchflowBeanConfiguration().mcpInspectionController(linktor, provider);
    }

    private static List<String> ferramentas(McpInspectionController inspecao, String tenant) {
        comoTenant(tenant);
        McpServerIntrospectionDto dto = inspecao.introspect("linktor");
        assertThat(dto.error()).as("erro da inspeção").isNull();
        return dto.tools().stream().map(McpToolDto::name).toList();
    }

    @Test
    @DisplayName("cada tenant recebe o processo subido com a chave dele")
    void umProcessoPorTenant() {
        salva("tenant-a", "chave-do-a");
        salva("tenant-b", "chave-do-b");
        McpInspectionController inspecao = inspecao(null);

        assertThat(ferramentas(inspecao, "tenant-a")).containsExactly("ferramenta-chave-do-a");
        assertThat(ferramentas(inspecao, "tenant-b")).containsExactly("ferramenta-chave-do-b");
        // No mesmo tenant, o processo continua o mesmo (o cache vale).
        assertThat(ferramentas(inspecao, "tenant-a")).containsExactly("ferramenta-chave-do-a");
        assertThat(criados).extracting(c -> c.chave).containsExactly("chave-do-a", "chave-do-b");
    }

    @Test
    @DisplayName("salvar outra chave fecha o processo daquele tenant, e o próximo sobe com ela")
    void outraChaveDescartaOProcesso() {
        salva("tenant-a", "chave-velha");
        salva("tenant-b", "chave-do-b");
        McpInspectionController inspecao = inspecao(null);
        ferramentas(inspecao, "tenant-a");
        ferramentas(inspecao, "tenant-b");
        ClientFalso velho = criados.get(0);
        ClientFalso doB = criados.get(1);

        salva("tenant-a", "chave-nova");

        // O processo antigo tem a chave velha no ambiente: fechado, não só esquecido.
        assertThat(velho.fechado).isTrue();
        assertThat(ferramentas(inspecao, "tenant-a")).containsExactly("ferramenta-chave-nova");
        // O do outro tenant segue de pé.
        assertThat(doB.fechado).isFalse();
        assertThat(ferramentas(inspecao, "tenant-b")).containsExactly("ferramenta-chave-do-b");
        assertThat(criados).hasSize(3);
    }

    @Test
    @DisplayName("salvar a mesma configuração (a chave mascarada de volta) não derruba o processo")
    void mesmaConfiguracaoNaoDescarta() {
        salva("tenant-a", "chave-longa-do-a");
        McpInspectionController inspecao = inspecao(null);
        ferramentas(inspecao, "tenant-a");

        comoTenant("tenant-a");
        // A tela reenvia a máscara que o GET devolveu para dizer "mantenha a chave".
        linktor.update(new LinktorConfigDto(true, "http://linktor.local/api/v1", linktor.get().apiKey(), "",
                "node linktor-mcp", 30));

        assertThat(criados.get(0).fechado).isFalse();
        ferramentas(inspecao, "tenant-a");
        assertThat(criados).hasSize(1);
    }

    @Test
    @DisplayName("um ref 'linktor' em archflow.mcp.servers não toma o lugar do Linktor por tenant")
    void refComONomeDoLinktorFicaDeFora() {
        salva("tenant-a", "chave-do-a");
        MockEnvironment env = new MockEnvironment()
                // Ninguém escuta nessa porta: se este servidor substituísse o Linktor, a inspeção daria erro.
                .withProperty("archflow.mcp.servers.linktor.base-url", "http://127.0.0.1:9/mcp");
        McpAgentHost host = new ArchflowBeanConfiguration().mcpAgentHost(mock(McpAgentRunner.class), env, "", "", "");
        McpInspectionController inspecao = inspecao(host);

        comoTenant("tenant-a");
        assertThat(inspecao.listServerNames()).containsExactly("linktor");
        assertThat(ferramentas(inspecao, "tenant-a")).containsExactly("ferramenta-chave-do-a");
    }

    /** Client que lista uma ferramenta com a chave com que foi criado no nome. */
    private static final class ClientFalso implements McpClient {
        final String chave;
        volatile boolean conectado;
        volatile boolean fechado;

        ClientFalso(String chave) {
            this.chave = chave;
        }

        @Override
        public void connect() {
            conectado = true;
        }

        @Override
        public CompletableFuture<McpModel.ServerInfo> initialize() {
            return CompletableFuture.completedFuture(null);
        }

        @Override
        public void initialized() {
        }

        @Override
        public boolean isConnected() {
            return conectado && !fechado;
        }

        @Override
        public void close() {
            fechado = true;
        }

        @Override
        public CompletableFuture<List<McpModel.Tool>> listTools() {
            return CompletableFuture.completedFuture(
                    List.of(new McpModel.Tool("ferramenta-" + chave, "do processo da chave " + chave,
                            Map.of("type", "object"))));
        }

        @Override
        public McpModel.ServerCapabilities getServerCapabilities() {
            return null;
        }

        @Override
        public McpModel.ServerMetadata getServerMetadata() {
            return null;
        }
    }
}
