package br.com.archflow.api.flow.adapter;

import br.com.archflow.api.admin.dto.GlobalConfigDto.ToggleModelRequest;
import br.com.archflow.api.admin.impl.GlobalConfigControllerImpl;
import br.com.archflow.api.config.ArchflowBeanConfiguration;
import br.com.archflow.api.flow.DefaultFlowStepFactory;
import br.com.archflow.api.flow.DefaultWorkflowDeserializer;
import br.com.archflow.api.orchestration.DynamicWorkflowService;
import br.com.archflow.langchain4j.provider.TenantModelPolicy;
import br.com.archflow.model.engine.DefaultExecutionContext;
import br.com.archflow.model.engine.ExecutionContext;
import br.com.archflow.model.enums.StepStatus;
import br.com.archflow.model.flow.Flow;
import br.com.archflow.model.flow.StepResult;
import br.com.archflow.plugin.api.catalog.DefaultComponentCatalog;
import dev.langchain4j.memory.chat.MessageWindowChatMemory;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * RCHFLW-248: desligar um modelo em /admin/global só o tirava do seletor do designer — o fluxo que já o
 * usava seguia rodando. Agora o bean {@code tenantModelPolicy} (o ponto que os nós de chat, os agentes e
 * o decision consultam) recusa o modelo desligado para todos os tenants, antes de chamar o provedor.
 */
@DisplayName("Modelo desligado na Configuração global não executa (RCHFLW-248)")
class ModeloDesligadoNaoExecutaTest {

    private static final String PROVIDER = "provider-de-teste";

    private GlobalConfigControllerImpl global;
    private TenantModelPolicy politica;
    private DefaultFlowStepFactory factory;

    @SuppressWarnings("unchecked")
    @BeforeEach
    void setUp() {
        LangChainAdapterBridgeTest.TestAdapterFactory.created.clear();
        global = new GlobalConfigControllerImpl("openrouter", "m-padrao, m-a, m-b");
        ObjectProvider<GlobalConfigControllerImpl> globalProvider = mock(ObjectProvider.class);
        when(globalProvider.getIfAvailable()).thenReturn(global);
        politica = new ArchflowBeanConfiguration()
                .tenantModelPolicy(mock(ObjectProvider.class), globalProvider, "m-padrao");
        factory = new DefaultFlowStepFactory(new DefaultComponentCatalog(),
                mock(DynamicWorkflowService.class), null, null, null);
        factory.setModelPolicy(politica);
    }

    private StepResult executar(String model, String tenant) {
        Map<String, Object> node = new HashMap<>();
        node.put("id", "s1");
        node.put("type", "llm-chat");
        node.put("componentId", "llm-chat");
        node.put("config", Map.of("provider", PROVIDER, "model", model));
        Map<String, Object> json = new HashMap<>();
        json.put("id", "wf");
        json.put("metadata", Map.of("name", "Chat"));
        json.put("steps", List.of(node));
        Flow flow = new DefaultWorkflowDeserializer(factory).toFlow(json);
        ExecutionContext ctx = new DefaultExecutionContext(tenant, "u", "run-1",
                MessageWindowChatMemory.builder().maxMessages(5).build());
        ctx.set("input", "oi");
        return flow.getSteps().get(0).execute(ctx).join();
    }

    @Test
    @DisplayName("nó de chat com modelo desligado: FAILED com a mensagem da plataforma, e o adapter nem nasce")
    void desligadoFalhaAntesDoProvedor() {
        assertThat(executar("m-a", "acme").getStatus()).isEqualTo(StepStatus.COMPLETED);
        LangChainAdapterBridgeTest.TestAdapterFactory.created.clear();

        global.toggleModel("m-a", new ToggleModelRequest(false));

        for (String tenant : List.of("acme", "SYSTEM")) {
            StepResult result = executar("m-a", tenant);
            assertThat(result.getStatus()).isEqualTo(StepStatus.FAILED);
            assertThat(result.getOutput() + " " + result.getErrors())
                    .contains("Model 'm-a'")
                    .contains("disabled by the platform administrator (global configuration)");
        }
        assertThat(LangChainAdapterBridgeTest.TestAdapterFactory.created)
                .as("nenhuma requisição pode sair com o modelo desligado")
                .isEmpty();
    }

    @Test
    @DisplayName("ligado e fora do catálogo seguem executando; religar volta a executar")
    void ligadoForaDoCatalogoEReligado() {
        global.toggleModel("m-a", new ToggleModelRequest(false));

        assertThat(executar("m-b", "acme").getStatus()).isEqualTo(StepStatus.COMPLETED);
        assertThat(executar("fora-do-catalogo", "acme").getStatus()).isEqualTo(StepStatus.COMPLETED);

        global.toggleModel("m-a", new ToggleModelRequest(true));
        assertThat(executar("m-a", "acme").getStatus()).isEqualTo(StepStatus.COMPLETED);
    }

    @Test
    @DisplayName("o padrão da plataforma desligado em dados antigos não é recusado (nós sem modelo seguem)")
    void padraoDesligadoEmDadosAntigosNaoQuebra() {
        global.toggleModel("m-padrao", new ToggleModelRequest(false));

        global.toggleModel("m-a", new ToggleModelRequest(false));

        assertThat(politica.disabledModels()).containsExactly("m-a");
        assertThat(executar("m-padrao", "acme").getStatus()).isEqualTo(StepStatus.COMPLETED);
    }
}
