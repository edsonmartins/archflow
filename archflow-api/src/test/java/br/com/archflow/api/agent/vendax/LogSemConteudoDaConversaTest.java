package br.com.archflow.api.agent.vendax;

import br.com.archflow.agent.tool.ToolContext;
import br.com.archflow.agent.tool.ToolInterceptorChain;
import br.com.archflow.agent.tool.ToolResult;
import br.com.archflow.api.agent.mcp.McpAgentRunner;
import br.com.archflow.api.agent.qp.QpAgentService;
import br.com.archflow.api.config.ArchflowBeanConfiguration;
import br.com.archflow.api.mcp.vendax.VendaxMcpClientProvider;
import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;

import java.util.List;
import java.util.concurrent.ExecutorService;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.nullable;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** O que o cliente escreve, e o que o agente responde, não vai a log numa execução que dá certo. */
@DisplayName("log sem o conteúdo da conversa")
class LogSemConteudoDaConversaTest {

    private static final String MARCA = "MARCA-9c1e-do-cliente";

    private final Logger archflow = (Logger) LoggerFactory.getLogger("br.com.archflow");
    private final ListAppender<ILoggingEvent> logs = new ListAppender<>();
    private Level antes;

    @BeforeEach
    void escuta() {
        antes = archflow.getLevel();
        // O nível padrão do servidor.
        archflow.setLevel(Level.DEBUG);
        logs.start();
        archflow.addAppender(logs);
    }

    @AfterEach
    void para() {
        archflow.detachAppender(logs);
        archflow.setLevel(antes);
    }

    private List<String> linhas() {
        return logs.list.stream().map(ILoggingEvent::getFormattedMessage).toList();
    }

    private static void executarNo(boolean entradaNoLog) throws Exception {
        ToolInterceptorChain doServidor = new ArchflowBeanConfiguration().toolInterceptorChain(entradaNoLog);
        ToolInterceptorChain.builder().addInterceptors(doServidor.getInterceptors())
                .toolExecutor(tc -> ToolResult.success("resposta " + MARCA)).build()
                .execute(ToolContext.builder().executionId("no-1").toolName("mcp-agent")
                        .input("mensagem " + MARCA).build());
    }

    @Test
    @DisplayName("nó de fluxo: o início e o fim ficam no log, a entrada e a saída não")
    void noDeFluxo() throws Exception {
        executarNo(false);

        assertThat(linhas()).anyMatch(l -> l.contains("Iniciando execução da tool mcp-agent"))
                .anyMatch(l -> l.contains("executada com sucesso"))
                .noneMatch(l -> l.contains(MARCA));
    }

    @Test
    @DisplayName("archflow.tools.log-input=true devolve a entrada ao log, para investigar")
    void entradaLigada() throws Exception {
        executarNo(true);

        assertThat(linhas()).anyMatch(l -> l.contains("mensagem " + MARCA))
                .noneMatch(l -> l.contains("resposta " + MARCA));
    }

    @Test
    @DisplayName("QP sem cotação: fica a conversa e o tamanho da resposta, não o texto")
    void qpSemCotacao() {
        QpAgentService qp = mock(QpAgentService.class);
        when(qp.quote(any(), nullable(String.class), any())).thenReturn(
                new QpAgentService.QpResult("qual embalagem, " + MARCA + "?", List.of(), null, "qp-1"));
        new VendaxAgentDispatcher(qp, mock(McpAgentRunner.class), mock(VendaxMcpClientProvider.class),
                new VendaxAgentDispatcherTest.CapturingSender(), mock(ExecutorService.class))
                .runAndReport(new VendaxInvoke("1.0", "t1", "conv-7", "QP", "m1", MARCA, null, "teste",
                        "trace-7", null, null, null, null));

        assertThat(linhas()).anyMatch(l -> l.contains("sem cotação") && l.contains("conv-7"))
                .noneMatch(l -> l.contains(MARCA));
    }

    @Test
    @DisplayName("CS com motivo fora do vocabulário: o valor não vai ao log")
    void motivoDoCs() {
        MotivoDaLeitura.normalizar("{\"score\":1,\"" + MotivoDaLeitura.CAMPO + "\":\"" + MARCA + "\"}");

        assertThat(linhas()).anyMatch(l -> l.contains("fora do vocabulário"))
                .noneMatch(l -> l.contains(MARCA));
    }
}
