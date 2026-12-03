package br.com.archflow.api.web.workflow;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import br.com.archflow.api.config.GlobalExceptionHandler;
import br.com.archflow.api.flow.WorkflowDeserializer;
import br.com.archflow.api.workflow.WorkflowYamlBridge;
import br.com.archflow.engine.api.FlowEngine;
import br.com.archflow.engine.persistence.FlowRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/**
 * QA8 (RCHFLW-252): o POST, o PUT e o Salvar YAML gravavam qualquer {@code metadata.name} — vazio (o card da lista
 * ficava sem título) ou com milhares de caracteres.
 */
@DisplayName("nome do fluxo: vazio ou longo demais é recusado no POST, no PUT e no Salvar YAML (QA8)")
class NomeDoFluxoValidadoTest {

    private final ObjectMapper json = new ObjectMapper();
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        var store = new InMemoryWorkflowRuntimeStore();
        var crud = new SpringWorkflowCrudController(store, mock(WorkflowDeserializer.class),
                mock(FlowEngine.class), mock(FlowRepository.class), null, null);
        var yaml = new SpringWorkflowYamlController(store, new WorkflowYamlBridge());
        mvc = MockMvcBuilders.standaloneSetup(crud, yaml).setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    @Test
    @DisplayName("POST com nome em branco ou acima do teto → 400 WORKFLOW_NAME_INVALID; no teto, grava")
    void postValidaONome() throws Exception {
        MvcResult vazio = mvc.perform(json(post("/api/workflows"), documento("   "))).andReturn();
        assertThat(vazio.getResponse().getStatus()).isEqualTo(400);
        assertThat(corpo(vazio).get("code")).isEqualTo("WORKFLOW_NAME_INVALID");

        String longo = "x".repeat(SpringWorkflowCrudController.NAME_MAX_LENGTH + 1);
        assertThat(mvc.perform(json(post("/api/workflows"), documento(longo))).andReturn().getResponse().getStatus())
                .isEqualTo(400);

        String noTeto = "x".repeat(SpringWorkflowCrudController.NAME_MAX_LENGTH);
        assertThat(mvc.perform(json(post("/api/workflows"), documento(noTeto))).andReturn().getResponse().getStatus())
                .isEqualTo(201);
    }

    @Test
    @DisplayName("documento sem metadata (scripts, VendaX) segue aceito")
    void semMetadataSegueAceito() throws Exception {
        MvcResult criado = mvc.perform(json(post("/api/workflows"), Map.of("steps", List.of()))).andReturn();
        assertThat(criado.getResponse().getStatus()).isEqualTo(201);
    }

    @Test
    @DisplayName("PUT com nome vazio → 400, e o nome gravado fica")
    void putValidaONome() throws Exception {
        String id = cria("Original");
        MvcResult recusado = mvc.perform(json(put("/api/workflows/" + id), documento(""))).andReturn();
        assertThat(recusado.getResponse().getStatus()).isEqualTo(400);
        assertThat(nome(corpo(mvc.perform(get("/api/workflows/" + id)).andReturn()))).isEqualTo("Original");
    }

    @Test
    @DisplayName("Salvar YAML com metadata.name vazio ou longo demais → 400, e o nome gravado fica")
    void yamlValidaONome() throws Exception {
        String id = cria("Original");
        String lido = String.valueOf(corpo(mvc.perform(get("/api/workflows/" + id + "/yaml")).andReturn()).get("yaml"));
        assertThat(lido).contains("Original");

        // Vazio: a ponte do YAML já recusava; continua 400.
        MvcResult vazio = salvaYaml(id, lido.replace("Original", ""));
        assertThat(vazio.getResponse().getStatus()).isEqualTo(400);

        // Longo demais: só a regra nova recusa, dizendo o campo.
        String longo = "x".repeat(SpringWorkflowCrudController.NAME_MAX_LENGTH + 1);
        MvcResult recusado = salvaYaml(id, lido.replace("Original", longo));
        assertThat(recusado.getResponse().getStatus()).isEqualTo(400);
        assertThat(String.valueOf(corpo(recusado).get("reason"))).contains("metadata.name");
        assertThat(nome(corpo(mvc.perform(get("/api/workflows/" + id)).andReturn()))).isEqualTo("Original");
    }

    private MvcResult salvaYaml(String id, String yaml) throws Exception {
        return mvc.perform(json(put("/api/workflows/" + id + "/yaml"), Map.of("id", id, "yaml", yaml))).andReturn();
    }

    // ── helpers ──────────────────────────────────────────────────

    private String cria(String nome) throws Exception {
        return String.valueOf(corpo(mvc.perform(json(post("/api/workflows"), documento(nome))).andReturn())
                .get("id"));
    }

    private MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder pedido, Map<String, ?> corpo)
            throws Exception {
        return pedido.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(corpo));
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> corpo(MvcResult resultado) throws Exception {
        return json.readValue(resultado.getResponse().getContentAsString(), Map.class);
    }

    private static Map<String, Object> documento(String nome) {
        return Map.of("metadata", Map.of("name", nome, "version", "1.0.0"),
                "steps", List.of(Map.of("id", "out", "type", "output", "label", "Saída")),
                "configuration", Map.of());
    }

    @SuppressWarnings("unchecked")
    private static String nome(Map<String, Object> doc) {
        return String.valueOf(((Map<String, Object>) doc.get("metadata")).get("name"));
    }
}
