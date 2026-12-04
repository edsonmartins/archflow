package br.com.archflow.api.web.workflow;

import br.com.archflow.api.agent.vendax.VendaxAgentDispatcher;
import br.com.archflow.api.agent.vendax.VendaxInvokeController;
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
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

/**
 * RCHFLW-292: o Salvar YAML vazio ou com id trocado mostrava só "Bad Request". As recusas do
 * {@link SpringWorkflowYamlController} são {@code ResponseStatusException}; sem handler, o Spring as transforma no
 * erro padrão (despacho para {@code /error}), que não traz a frase.
 *
 * <p>A primeira correção ligou {@code spring.web.error.include-message: always} — para a API inteira. Com isso o
 * corpo de qualquer 400/500 sem handler passava a levar o texto da exceção: o {@code POST /api/agents/invoke} (rota
 * pública, a do VendaX Core) com corpo vazio respondia com a assinatura Java de
 * {@code VendaxInvokeController.invoke}, e um 500 com a mensagem interna da exceção. Agora a propriedade fica
 * desligada e a frase sai do {@code @ExceptionHandler} local do controller de YAML. Este teste prova os dois lados:
 * as recusas do YAML com {@code message}, e o erro padrão do resto da API sem ela.</p>
 *
 * <p>Por que um Tomcat de verdade, numa porta aleatória: quem despacha para {@code /error} é o contêiner, e o MockMvc
 * não faz isso — com ele o corpo do erro padrão vem vazio com ou sem a propriedade. E o teste não define a
 * propriedade: lê o {@code application.yml} que vai no jar, para quebrar se alguém voltar a ligá-la.</p>
 */
@DisplayName("Recusas do YAML trazem a frase; o erro padrão do resto da API não (RCHFLW-292)")
class MensagemNoCorpoDoErroTest {

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final HttpClient HTTP = HttpClient.newHttpClient();
    /** Texto de uma exceção interna; não pode chegar ao corpo da resposta. */
    private static final String FALHA_INTERNA = "Failed to list workflow documents";

    private static ConfigurableApplicationContext contexto;
    private static String base;

    /** Uma rota qualquer que estoura sem handler, como o JDBC fora do ar. */
    @RestController
    static class RotaQueFalha {
        @GetMapping("/api/teste/falha")
        String falha() {
            throw new RuntimeException(FALHA_INTERNA);
        }
    }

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

        /** A rota do VendaX Core, como no servidor: o que ela devolve não pode mudar. */
        @Bean
        VendaxInvokeController vendaxInvokeController() {
            return new VendaxInvokeController(mock(VendaxAgentDispatcher.class));
        }

        @Bean
        RotaQueFalha rotaQueFalha() {
            return new RotaQueFalha();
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
                .header("Accept", "application/json")
                .PUT(HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(corpo)))
                .build();
        return HTTP.send(req, HttpResponse.BodyHandlers.ofString());
    }

    private static HttpResponse<String> invoke(String corpo) throws Exception {
        HttpRequest req = HttpRequest.newBuilder(URI.create(base + "/api/agents/invoke"))
                .header("Content-Type", "application/json")
                .header("Accept", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(corpo))
                .build();
        return HTTP.send(req, HttpResponse.BodyHandlers.ofString());
    }

    /** O corpo do erro padrão sem a frase da exceção: nem {@code message}, nem nome de classe, nem o texto. */
    private static void semDetalheInterno(HttpResponse<String> res, String... textosDaExcecao) throws Exception {
        JsonNode corpo = JSON.readTree(res.body());
        assertThat(corpo.has("message")).as(res.body()).isFalse();
        assertThat(corpo.has("trace")).as(res.body()).isFalse();
        assertThat(res.body()).doesNotContain("br.com.archflow", "java.", "org.springframework");
        for (String texto : textosDaExcecao) {
            assertThat(res.body()).doesNotContain(texto);
        }
    }

    @Test
    @DisplayName("YAML vazio: 400 com message \"YAML payload is empty\"")
    void yamlVazio() throws Exception {
        HttpResponse<String> res = putYaml("wf-1", Map.of("id", "wf-1", "yaml", ""));

        assertThat(res.statusCode()).isEqualTo(400);
        JsonNode corpo = JSON.readTree(res.body());
        assertThat(corpo.path("message").asText()).as(res.body()).isEqualTo("YAML payload is empty");
        assertThat(corpo.path("status").asInt()).isEqualTo(400);
        // Sem `reason`: nesse campo a tela lê o problema de um YAML inválido e mostraria "YAML inválido: …" no lugar
        // de "O YAML está vazio…" (mensagemDeYamlInvalido, archflow-ui/src/lib/errorMessage.ts).
        assertThat(corpo.has("reason")).as(res.body()).isFalse();
        // O stacktrace continua fora do corpo.
        assertThat(corpo.has("trace")).isFalse();
    }

    @Test
    @DisplayName("id trocado: 400 com a frase que nomeia os dois ids")
    void idTrocado() throws Exception {
        HttpResponse<String> res = putYaml("wf-1",
                Map.of("id", "wf-1", "yaml", "id: outro\nmetadata:\n  name: Teste\n  version: 1.0.0\nsteps: []\n"));

        assertThat(res.statusCode()).isEqualTo(400);
        JsonNode corpo = JSON.readTree(res.body());
        assertThat(corpo.path("message").asText()).as(res.body())
                .isEqualTo("YAML id 'outro' does not match URL id 'wf-1'");
        assertThat(corpo.has("reason")).as(res.body()).isFalse();
    }

    @Test
    @DisplayName("fluxo que não existe: 404 com message \"Workflow not found: …\"")
    void fluxoInexistente() throws Exception {
        HttpResponse<String> res = putYaml("wf-x", Map.of("id", "wf-x", "yaml", "id: wf-x\n"));

        assertThat(res.statusCode()).isEqualTo(404);
        assertThat(JSON.readTree(res.body()).path("message").asText()).as(res.body())
                .isEqualTo("Workflow not found: wf-x");
    }

    @Test
    @DisplayName("POST /api/agents/invoke com corpo vazio: 400 sem a assinatura do controller")
    void invokeComCorpoVazio() throws Exception {
        HttpResponse<String> res = invoke("");

        assertThat(res.statusCode()).isEqualTo(400);
        semDetalheInterno(res, "Required request body is missing", "VendaxInvoke");
    }

    @Test
    @DisplayName("POST /api/agents/invoke com JSON inválido: 400 sem o erro do Jackson")
    void invokeComJsonInvalido() throws Exception {
        HttpResponse<String> res = invoke("{\"tenantId\":");

        assertThat(res.statusCode()).isEqualTo(400);
        semDetalheInterno(res, "JSON parse error", "VendaxInvoke");
    }

    @Test
    @DisplayName("500 sem handler: o corpo não traz a mensagem da exceção")
    void falhaSemHandler() throws Exception {
        HttpRequest req = HttpRequest.newBuilder(URI.create(base + "/api/teste/falha"))
                .header("Accept", "application/json")
                .GET()
                .build();
        HttpResponse<String> res = HTTP.send(req, HttpResponse.BodyHandlers.ofString());

        assertThat(res.statusCode()).isEqualTo(500);
        semDetalheInterno(res, FALHA_INTERNA, "RuntimeException");
    }
}
