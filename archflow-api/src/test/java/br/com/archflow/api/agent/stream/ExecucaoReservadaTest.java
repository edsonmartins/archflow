package br.com.archflow.api.agent.stream;

import br.com.archflow.agent.persistence.InMemoryFlowRepository;
import br.com.archflow.agent.tool.ToolInterceptorChain;
import br.com.archflow.agent.tool.interceptor.LoggingInterceptor;
import br.com.archflow.api.agent.mcp.McpAgentHost;
import br.com.archflow.api.agent.mcp.McpAgentRunner;
import br.com.archflow.api.agent.vendax.AgentFlowRunner;
import br.com.archflow.api.agent.vendax.DefinicaoDeAgente;
import br.com.archflow.api.agent.vendax.VendaxAgentDispatcher;
import br.com.archflow.api.agent.vendax.VendaxInvoke;
import br.com.archflow.api.agent.vendax.VendaxResult;
import br.com.archflow.api.agent.vendax.VendaxResultSender;
import br.com.archflow.api.agent.vendax.VendaxUsoRelato;
import br.com.archflow.api.flow.DefaultFlowStepFactory;
import br.com.archflow.api.flow.DefaultWorkflowDeserializer;
import br.com.archflow.api.flow.FlowEngineFactory;
import br.com.archflow.api.flow.InMemoryStateManager;
import br.com.archflow.engine.api.FlowEngine;
import br.com.archflow.langchain4j.mcp.McpClient;
import br.com.archflow.langchain4j.provider.LLMConfigResolver;
import br.com.archflow.langchain4j.provider.LLMResolutionRequest;
import br.com.archflow.model.config.ResolvedLLMConfig;
import br.com.archflow.model.flow.Flow;
import br.com.archflow.model.flow.FlowState;
import br.com.archflow.plugin.api.catalog.DefaultComponentCatalog;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.AppenderBase;
import dev.langchain4j.data.message.AiMessage;
import dev.langchain4j.model.chat.ChatModel;
import dev.langchain4j.model.chat.request.ChatRequest;
import dev.langchain4j.model.chat.response.ChatResponse;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyEmitter.DataWithMediaType;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import java.util.logging.Handler;
import java.util.logging.LogRecord;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * A chamada de um sistema com chave própria, com motor, fábrica, laço e dispatcher reais; só o modelo e
 * o envio ao Core são de teste. O texto marcado não pode aparecer em lugar nenhum além da conexão e do
 * modelo — e o caso da rota comum, ao lado, prova que o teste o veria se aparecesse.
 */
@DisplayName("execução reservada (sistema com chave própria)")
class ExecucaoReservadaTest {

    private static final String MARCA = "MARCA-7f3a-pergunta";
    private static final ResolvedLLMConfig CONFIG = ResolvedLLMConfig.builder()
            .provider("openrouter").model("modelo-de-teste").build();

    private static final class Conexao extends SseEmitter {
        final List<String> escrito = new CopyOnWriteArrayList<>();
        final CountDownLatch encerrada = new CountDownLatch(1);
        volatile boolean caiu;

        Conexao() {
            super(0L);
        }

        @Override
        public synchronized void send(SseEventBuilder builder) throws IOException {
            if (caiu) {
                throw new IOException("Broken pipe");
            }
            StringBuilder sb = new StringBuilder();
            for (DataWithMediaType parte : builder.build()) {
                sb.append(parte.getData());
            }
            escrito.add(sb.toString());
        }

        @Override
        public void complete() {
            super.complete();
            encerrada.countDown();
        }

        String tudo() {
            return String.join("\n", escrito);
        }
    }

    private final List<String> logs = new CopyOnWriteArrayList<>();
    private final List<String> aoCore = new CopyOnWriteArrayList<>();
    private final List<String> gravados = new CopyOnWriteArrayList<>();
    private final List<String> pedidosAoModelo = new CopyOnWriteArrayList<>();
    private final List<Conexao> conexoes = new CopyOnWriteArrayList<>();
    private volatile Supplier<String> modelo = () -> "{\"texto\":\"" + MARCA + " resposta\"}";
    private final ExecucoesEmAndamento execucoes = new ExecucoesEmAndamento();
    private InvocacaoEmFluxo invocacao;

    private final AppenderBase<ILoggingEvent> logback = new AppenderBase<>() {
        @Override
        protected void append(ILoggingEvent e) {
            StringBuilder linha = new StringBuilder(e.getFormattedMessage());
            for (var t = e.getThrowableProxy(); t != null; t = t.getCause()) {
                linha.append(" | ").append(t.getMessage());
            }
            logs.add(linha.toString());
        }
    };
    private final Handler jul = new Handler() {
        @Override
        public void publish(LogRecord r) {
            logs.add(r.getMessage() + (r.getThrown() == null ? "" : " | " + r.getThrown()));
        }

        @Override
        public void flush() {
        }

        @Override
        public void close() {
        }
    };

    private static ch.qos.logback.classic.Logger raiz() {
        return (ch.qos.logback.classic.Logger) LoggerFactory.getLogger("ROOT");
    }

    @BeforeEach
    void monta() {
        logback.setContext(raiz().getLoggerContext());
        logback.start();
        raiz().addAppender(logback);
        java.util.logging.Logger.getLogger("").addHandler(jul);

        LLMConfigResolver resolver = new LLMConfigResolver() {
            @Override public ResolvedLLMConfig resolve(LLMResolutionRequest r) { return CONFIG; }
            @Override public ChatModel resolveModel(LLMResolutionRequest r) {
                return new ChatModel() {
                    @Override public ChatResponse chat(ChatRequest pedido) {
                        pedidosAoModelo.add(pedido.messages().toString());
                        return ChatResponse.builder().aiMessage(AiMessage.from(modelo.get())).build();
                    }
                };
            }
        };
        McpAgentRunner laco = new McpAgentRunner(resolver, CONFIG);
        McpAgentHost host = new McpAgentHost() {
            @Override public McpAgentRunner runner() { return laco; }
            @Override public McpClient clientFor(String tenantId, String serverRef) {
                throw new AssertionError("um agente sem ferramenta não fala com servidor MCP");
            }
        };
        var repositorio = new InMemoryFlowRepository() {
            @Override public void save(Flow flow) {
                gravados.add("fluxo " + flow.getId());
                super.save(flow);
            }
        };
        var estado = new br.com.archflow.engine.core.StateManager() {
            private final InMemoryStateManager real = new InMemoryStateManager();
            @Override public void saveState(String id, FlowState s) {
                gravados.add("estado " + s.getVariables() + " " + s.getError());
                real.saveState(id, s);
            }
            @Override public FlowState loadState(String id) { return real.loadState(id); }
            @Override public void updateState(String id, br.com.archflow.model.flow.StateUpdate u) {
                real.updateState(id, u);
            }
            @Override public List<FlowState> findByStatus(br.com.archflow.model.flow.FlowStatus s) {
                return real.findByStatus(s);
            }
        };
        var beans = new StaticListableBeanFactory();
        beans.addBean("motor", FlowEngineFactory.create(repositorio, null, null, estado));
        var fabrica = new DefaultFlowStepFactory(new DefaultComponentCatalog(), null, null, null, null,
                ToolInterceptorChain.builder()
                // Com a entrada ligada no log: a reservada não pode aparecer nem assim.
                .addInterceptor(new LoggingInterceptor(true, true, true)).build());
        var runner = new AgentFlowRunner(new DefaultWorkflowDeserializer(fabrica),
                beans.getBeanProvider(FlowEngine.class), repositorio, host,
                FlowEngineFactory.createReservado(null, null, 4, 60_000L, 2, false));
        var sender = new VendaxResultSender("http://nao-chamar.invalid", "segredo-sintetico") {
            @Override public void send(VendaxResult r, String trace) { aoCore.add(r.toString()); }
            @Override public void relatarUso(VendaxUsoRelato r) { aoCore.add(r.toString()); }
        };
        var dispatcher = new VendaxAgentDispatcher(null, null, null, sender, null, null, runner);
        invocacao = new InvocacaoEmFluxo(dispatcher, execucoes,
                new ResultadoGuardadoEmMemoria(Duration.ofMinutes(10)), 10, Duration.ofMillis(300), 5, () -> {
                    Conexao c = new Conexao();
                    conexoes.add(c);
                    return c;
                });
    }

    @AfterEach
    void desmonta() {
        invocacao.close();
        raiz().detachAppender(logback);
        java.util.logging.Logger.getLogger("").removeHandler(jul);
    }

    private static Map<String, Object> passo(Map<String, Object> config) {
        return Map.of("id", "responder", "type", "mcp-agent", "componentId", "mcp-agent",
                "connections", List.of(), "config", config);
    }

    private static final Map<String, Object> SEM_FERRAMENTA =
            passo(Map.of("systemPrompt", "responda", "tools", List.of(), "maxIterations", 1));

    private static VendaxInvoke invoke(String chave, Map<String, Object> passo, long timeoutMs) {
        return new VendaxInvoke("1.0", "t1", "c1", "assistente", null, MARCA, null, null, "trace-1",
                "{\"dados\":\"" + MARCA + "\"}", null, null, chave, null,
                new DefinicaoDeAgente("FLUXO", Map.of("id", "f", "metadata", Map.of("name", "F"),
                        "steps", List.of(passo)), null, "resposta@1", List.of(), Map.of(),
                        Map.of("timeout_ms", timeoutMs), "demo@1"));
    }

    private Conexao chamar(VendaxInvoke invoke, String sistema) {
        assertThat(invocacao.iniciar(invoke, sistema)).isInstanceOf(InvocacaoEmFluxo.Admissao.Aceita.class);
        return conexoes.get(conexoes.size() - 1);
    }

    private void terminar() throws Exception {
        for (int i = 0; i < 1000 && invocacao.ativas() > 0; i++) {
            Thread.sleep(10);
        }
        assertThat(invocacao.ativas()).isZero();
        // O que o motor ainda escreve depois de o resultado sair.
        Thread.sleep(200);
    }

    private void nadaFicou() {
        assertThat(gravados).as("nem o fluxo nem o estado são gravados").isEmpty();
        assertThat(aoCore).as("nada vai ao Core").isEmpty();
        assertThat(logs).as("o conteúdo não vai a log").isNotEmpty().noneMatch(l -> l.contains(MARCA));
    }

    @Test
    @DisplayName("a resposta sai na conexão, e o conteúdo não fica em estado, log nem webhook")
    void respostaSoNaConexao() throws Exception {
        Conexao c = chamar(invoke("k1", SEM_FERRAMENTA, 10_000), "fleet");
        terminar();

        assertThat(c.tudo()).contains("event:fim").contains(MARCA + " resposta")
                .contains("\"idempotencyKey\":\"k1\"").doesNotContain("fleet");
        assertThat(pedidosAoModelo).singleElement().asString().contains(MARCA);
        nadaFicou();
    }

    @Test
    @DisplayName("controle: na rota comum, o mesmo texto aparece no estado e no log")
    void rotaComumGrava() throws Exception {
        chamar(invoke("k1", SEM_FERRAMENTA, 10_000), null);
        terminar();

        assertThat(gravados).anyMatch(g -> g.contains(MARCA));
        assertThat(logs).anyMatch(l -> l.contains(MARCA));
    }

    @Test
    @DisplayName("o provedor falha citando a entrada: a mensagem não vai a log nem a quem chamou")
    void erroDoProvedorCitaAEntrada() throws Exception {
        modelo = () -> {
            throw new IllegalArgumentException("400: entrada inválida: " + MARCA);
        };
        Conexao c = chamar(invoke("k1", SEM_FERRAMENTA, 10_000), "fleet");
        terminar();

        assertThat(c.tudo()).contains("event:erro").contains("IllegalArgumentException").doesNotContain(MARCA);
        nadaFicou();
    }

    @Test
    @DisplayName("resposta que não é JSON: erro na conexão, sem webhook")
    void respostaIlegivel() throws Exception {
        modelo = () -> MARCA + " sem json";
        Conexao c = chamar(invoke("k1", SEM_FERRAMENTA, 10_000), "fleet");
        terminar();

        assertThat(c.tudo()).contains("event:erro").doesNotContain(MARCA);
        nadaFicou();
    }

    @Test
    @DisplayName("a conexão cai no meio: o resultado é descartado, e a chave pode ser repetida")
    void conexaoCai() throws Exception {
        CountDownLatch chamado = new CountDownLatch(1);
        CountDownLatch segue = new CountDownLatch(1);
        modelo = () -> {
            chamado.countDown();
            try {
                segue.await(5, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            return "{\"texto\":\"" + MARCA + "\"}";
        };
        Conexao c = chamar(invoke("k1", SEM_FERRAMENTA, 10_000), "fleet");
        assertThat(chamado.await(5, TimeUnit.SECONDS)).isTrue();
        c.caiu = true;
        Thread.sleep(700);
        segue.countDown();
        terminar();
        nadaFicou();

        modelo = () -> "{\"texto\":\"segunda\"}";
        Conexao segunda = chamar(invoke("k1", SEM_FERRAMENTA, 10_000), "fleet");
        terminar();
        assertThat(segunda.tudo()).contains("event:fim");
    }

    @Test
    @DisplayName("prazo vencido: erro na conexão, e nem o resultado nem o consumo tardio vão ao Core")
    void prazoVencido() throws Exception {
        modelo = () -> {
            try {
                Thread.sleep(800);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            return "{\"texto\":\"" + MARCA + "\"}";
        };
        Conexao c = chamar(invoke("k1", SEM_FERRAMENTA, 200), "fleet");
        terminar();
        Thread.sleep(1000);

        assertThat(c.tudo()).contains("event:erro").contains("200 ms");
        nadaFicou();
    }

    @Test
    @DisplayName("fluxo que grava por conta própria, ou com ferramenta, é recusado antes do modelo")
    void fluxoQueNaoCabe() throws Exception {
        List<Map<String, Object>> recusados = List.of(
                passo(Map.of("systemPrompt", "responda")),
                passo(Map.of("systemPrompt", "responda", "tools", List.of("consultar"))),
                Map.of("id", "a", "type", "approval", "connections", List.of(), "config",
                        Map.of("tools", List.of())),
                Map.of("id", "a", "type", "mcp-agent", "componentId", "outro", "connections", List.of(),
                        "config", Map.of("tools", List.of())));
        for (int i = 0; i < recusados.size(); i++) {
            Conexao c = chamar(invoke("k" + i, recusados.get(i), 10_000), "fleet");
            terminar();
            assertThat(c.tudo()).contains("event:erro").contains("\"recuperavel\":false");
        }
        assertThat(pedidosAoModelo).isEmpty();
        nadaFicou();
    }

    @Test
    @DisplayName("a mesma chave em dois sistemas são duas execuções: uma não lê a resposta da outra")
    void chavePorSistema() throws Exception {
        modelo = () -> "{\"texto\":\"resposta " + pedidosAoModelo.size() + "\"}";
        Conexao fleet = chamar(invoke("k1", SEM_FERRAMENTA, 10_000), "fleet");
        terminar();
        Conexao outro = chamar(invoke("k1", SEM_FERRAMENTA, 10_000), "outro");
        terminar();
        Conexao repetida = chamar(invoke("k1", SEM_FERRAMENTA, 10_000), "fleet");
        terminar();

        assertThat(fleet.tudo()).contains("resposta 1");
        assertThat(outro.tudo()).contains("resposta 2");
        assertThat(repetida.tudo()).as("a repetição do mesmo sistema não chama o modelo").contains("resposta 1");
        assertThat(pedidosAoModelo).hasSize(2);
    }

    @Test
    @DisplayName("um sistema não cancela a execução do outro")
    void cancelamentoPorSistema() throws Exception {
        CountDownLatch segue = new CountDownLatch(1);
        modelo = () -> {
            try {
                segue.await(5, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            return "{}";
        };
        chamar(invoke("k1", SEM_FERRAMENTA, 10_000), "fleet");

        assertThat(invocacao.cancelar("k1")).as("o Core").isFalse();
        assertThat(invocacao.cancelar("k1", "outro")).isFalse();
        assertThat(invocacao.cancelar("k1", "fleet")).isTrue();
        segue.countDown();
        terminar();
        nadaFicou();
    }
}
