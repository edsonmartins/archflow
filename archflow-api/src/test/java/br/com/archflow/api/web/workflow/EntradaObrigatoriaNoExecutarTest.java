package br.com.archflow.api.web.workflow;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import br.com.archflow.agent.persistence.InMemoryFlowRepository;
import br.com.archflow.api.audit.AuditTrail;
import br.com.archflow.api.flow.DefaultFlowStepFactory;
import br.com.archflow.api.flow.DefaultWorkflowDeserializer;
import br.com.archflow.api.flow.FlowEngineFactory;
import br.com.archflow.api.orchestration.DynamicWorkflowService;
import br.com.archflow.engine.persistence.FlowRepository;
import br.com.archflow.model.tenant.DefaultTenant;
import br.com.archflow.observability.audit.InMemoryAuditRepository;
import br.com.archflow.plugin.api.catalog.ComponentCatalog;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * RCHFLW-246 pelo {@code POST /api/workflows/{id}/execute} de verdade: o nó Entrada com "Rejeitar execução se a
 * entrada estiver ausente" ({@code inputRequired}) faz a execução sem entrada terminar FAILED, com o motivo na
 * coluna Erro. Antes só a UI conhecia a chave e a execução seguia como qualquer outra.
 */
@DisplayName("Executar: o nó Entrada com inputRequired recusa a execução sem entrada")
class EntradaObrigatoriaNoExecutarTest {

    private final InMemoryWorkflowRuntimeStore store = new InMemoryWorkflowRuntimeStore();

    private SpringWorkflowCrudController controller() {
        ComponentCatalog catalog = mock(ComponentCatalog.class);
        when(catalog.getComponent(anyString())).thenReturn(Optional.empty());
        var factory = new DefaultFlowStepFactory(catalog, mock(DynamicWorkflowService.class),
                mock(br.com.archflow.agent.streaming.EventStreamRegistry.class),
                mock(br.com.archflow.engine.core.StateManager.class), null);
        FlowRepository repo = new InMemoryFlowRepository();
        return new SpringWorkflowCrudController(store, new DefaultWorkflowDeserializer(factory),
                FlowEngineFactory.create(repo), repo, new AuditTrail(InMemoryAuditRepository::new), null);
    }

    private static Map<String, Object> fluxo(boolean inputRequired) {
        Map<String, Object> entrada = new HashMap<>(Map.of("id", "entrada", "type", "input", "componentId", "input",
                "label", "Pedido", "connections", List.of(Map.of("sourceId", "entrada", "targetId", "saida"))));
        if (inputRequired) {
            entrada.put("config", Map.of("inputRequired", true));
        }
        Map<String, Object> saida = Map.of("id", "saida", "type", "output", "componentId", "output",
                "label", "Saída");
        return new HashMap<>(Map.of("metadata", Map.of("name", "Entrada obrigatória"),
                "steps", List.of(entrada, saida)));
    }

    /** Roda pelo /execute e devolve a linha da execução quando ela termina. */
    private Map<String, Object> executar(boolean inputRequired, Map<String, Object> input) throws Exception {
        var crud = controller();
        String workflowId = String.valueOf(crud.create(fluxo(inputRequired)).getBody().get("id"));
        String executionId = String.valueOf(crud.execute(workflowId, input).getBody().get("executionId"));

        long limite = System.currentTimeMillis() + 15_000;
        while ("RUNNING".equals(store.getExecution(DefaultTenant.ID, executionId).get("status"))) {
            assertThat(System.currentTimeMillis()).as("a execução terminou").isLessThan(limite);
            Thread.sleep(20);
        }
        return store.getExecution(DefaultTenant.ID, executionId);
    }

    @Test
    @DisplayName("com inputRequired e sem entrada: FAILED, com o nó nomeado no erro")
    void semEntradaFalha() throws Exception {
        var execucao = executar(true, Map.of());

        assertThat(execucao).containsEntry("status", "FAILED");
        assertThat(String.valueOf(execucao.get("error")))
                .contains("O fluxo não passou na validação")
                .contains("o nó Entrada \"Pedido\" (entrada) exige uma entrada e nenhuma foi enviada");
    }

    @Test
    @DisplayName("com inputRequired e entrada em branco: FAILED")
    void entradaEmBrancoFalha() throws Exception {
        assertThat(executar(true, Map.of("input", "  "))).containsEntry("status", "FAILED");
    }

    @Test
    @DisplayName("com inputRequired e entrada presente: COMPLETED")
    void comEntradaCompleta() throws Exception {
        assertThat(executar(true, Map.of("message", "meu boleto venceu"))).containsEntry("status", "COMPLETED");
    }

    @Test
    @DisplayName("sem a chave, a execução sem entrada segue como antes: COMPLETED")
    void semAChaveCompleta() throws Exception {
        assertThat(executar(false, Map.of())).containsEntry("status", "COMPLETED");
    }
}
