package br.com.archflow.api.web.workflow;

import br.com.archflow.api.config.GlobalExceptionHandler;
import br.com.archflow.api.workflow.WorkflowYamlBridge;
import br.com.archflow.model.tenant.DefaultTenant;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.autoconfigure.ImportAutoConfiguration;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.http.converter.autoconfigure.HttpMessageConvertersAutoConfiguration;
import org.springframework.boot.jackson.autoconfigure.JacksonAutoConfiguration;
import org.springframework.boot.tomcat.autoconfigure.servlet.TomcatServletWebServerAutoConfiguration;
import org.springframework.boot.web.server.context.WebServerApplicationContext;
import org.springframework.boot.webmvc.autoconfigure.DispatcherServletAutoConfiguration;
import org.springframework.boot.webmvc.autoconfigure.WebMvcAutoConfiguration;
import org.springframework.boot.webmvc.autoconfigure.error.ErrorMvcAutoConfiguration;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * RCHFLW-292: o Salvar YAML vazio ou com id trocado mostrava só "Bad Request". As recusas do
 * {@link SpringWorkflowYamlController} são {@code ResponseStatusException}, que o Spring transforma no erro padrão
 * (despacho para {@code /error}); a frase só entra no corpo com {@code include-message}. No Spring Boot 4 essa
 * propriedade é {@code spring.web.error.include-message} — a {@code server.error.include-message} que o
 * application.yml usava foi descontinuada com nível "error" e é ignorada, então o corpo chegava
 * {@code {status, error: "Bad Request", path}} e a tela não tinha o que traduzir.
 *
 * <p>Por que um Tomcat de verdade, numa porta aleatória: quem despacha para {@code /error} é o contêiner, e o MockMvc
 * não faz isso — com ele o corpo vem vazio com ou sem a propriedade. E o teste não define a propriedade: lê o
 * {@code application.yml} que vai no jar, para quebrar se ela voltar ao nome antigo.</p>
 */
@DisplayName("Erro padrão do Spring traz a frase da ResponseStatusException (RCHFLW-292)")
class MensagemNoCorpoDoErroTest {

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final HttpClient HTTP = HttpClient.newHttpClient();

    private static ConfigurableApplicationContext contexto;
    private static String base;

    /** Só o necessário para o erro padrão do Spring MVC; o application.yml do jar entra como no servidor. */
    @Configuration(proxyBeanMethods = false)
    @ImportAutoConfiguration({
            TomcatServletWebServerAutoConfiguration.class,
            DispatcherServletAutoConfiguration.class,
            WebMvcAutoConfiguration.class,
            HttpMessageConvertersAutoConfiguration.class,
            JacksonAutoConfiguration.class,
            ErrorMvcAutoConfiguration.class})
    static class Aplicacao {

        @Bean
        SpringWorkflowYamlController yamlController() {
            InMemoryWorkflowRuntimeStore store = new InMemoryWorkflowRuntimeStore();
            Map<String, Object> doc = new LinkedHashMap<>();
            doc.put("id", "wf-1");
            doc.put("metadata", Map.of("name", "Teste", "version", "1.0.0"));
            doc.put("steps", List.of());
            store.putWorkflow(DefaultTenant.ID, "wf-1", doc);
            return new SpringWorkflowYamlController(store, new WorkflowYamlBridge());
        }

        @Bean
        GlobalExceptionHandler globalExceptionHandler() {
            return new GlobalExceptionHandler();
        }
    }

    @BeforeAll
    static void sobe() {
        contexto = new SpringApplicationBuilder(Aplicacao.class)
                .web(WebApplicationType.SERVLET)
                .properties("spring.main.banner-mode=off")
                // Porta livre qualquer. Como argumento de linha de comando, que vence o application.yml (16080, a do
                // servidor de verdade); um .properties() seria só padrão e perderia para ele.
                .run("--server.port=0");
        int porta = ((WebServerApplicationContext) contexto).getWebServer().getPort();
        assertThat(porta).isNotEqualTo(16080);
        base = "http://localhost:" + porta;
    }

    @AfterAll
    static void desce() {
        if (contexto != null) {
            contexto.close();
        }
    }

    private static HttpResponse<String> putYaml(String id, Map<String, Object> corpo) throws Exception {
        HttpRequest req = HttpRequest.newBuilder(URI.create(base + "/api/workflows/" + id + "/yaml"))
                .header("Content-Type", "application/json")
                .PUT(HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(corpo)))
                .build();
        return HTTP.send(req, HttpResponse.BodyHandlers.ofString());
    }

    @Test
    @DisplayName("YAML vazio: 400 com message \"YAML payload is empty\"")
    void yamlVazio() throws Exception {
        HttpResponse<String> res = putYaml("wf-1", Map.of("id", "wf-1", "yaml", ""));

        assertThat(res.statusCode()).isEqualTo(400);
        JsonNode corpo = JSON.readTree(res.body());
        assertThat(corpo.path("message").asText()).as(res.body()).isEqualTo("YAML payload is empty");
        // O stacktrace continua fora do corpo.
        assertThat(corpo.has("trace")).isFalse();
    }

    @Test
    @DisplayName("id trocado: 400 com a frase que nomeia os dois ids")
    void idTrocado() throws Exception {
        HttpResponse<String> res = putYaml("wf-1",
                Map.of("id", "wf-1", "yaml", "id: outro\nmetadata:\n  name: Teste\n  version: 1.0.0\nsteps: []\n"));

        assertThat(res.statusCode()).isEqualTo(400);
        assertThat(JSON.readTree(res.body()).path("message").asText()).as(res.body())
                .isEqualTo("YAML id 'outro' does not match URL id 'wf-1'");
    }

    @Test
    @DisplayName("fluxo que não existe: 404 com message \"Workflow not found: …\"")
    void fluxoInexistente() throws Exception {
        HttpResponse<String> res = putYaml("wf-x", Map.of("id", "wf-x", "yaml", "id: wf-x\n"));

        assertThat(res.statusCode()).isEqualTo(404);
        assertThat(JSON.readTree(res.body()).path("message").asText()).as(res.body())
                .isEqualTo("Workflow not found: wf-x");
    }
}
