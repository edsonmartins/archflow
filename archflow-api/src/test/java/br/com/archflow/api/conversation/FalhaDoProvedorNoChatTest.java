package br.com.archflow.api.conversation;

import br.com.archflow.agent.streaming.ArchflowEvent;
import br.com.archflow.agent.streaming.ArchflowEventType;
import br.com.archflow.agent.streaming.EventStreamRegistry;
import br.com.archflow.api.approval.impl.ApprovalQueueService;
import br.com.archflow.api.conversation.impl.ConversationControllerImpl;
import br.com.archflow.api.web.workflow.InMemoryWorkflowRuntimeStore;
import br.com.archflow.conversation.ConversationManager;
import br.com.archflow.conversation.form.InMemoryFormRegistry;
import br.com.archflow.conversation.message.ConversationMessage;
import br.com.archflow.conversation.service.ConversationService;
import br.com.archflow.conversation.service.DefaultConversationService;
import br.com.archflow.conversation.state.InMemorySuspendedConversationStore;
import br.com.archflow.langchain4j.provider.LLMConfigResolver;
import br.com.archflow.model.config.ResolvedLLMConfig;
import br.com.archflow.model.enums.ExecutionStatus;
import br.com.archflow.model.error.ExecutionError;
import br.com.archflow.model.error.ExecutionErrorType;
import br.com.archflow.model.flow.FlowResult;
import dev.langchain4j.model.chat.ChatModel;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletionException;
import java.util.concurrent.CopyOnWriteArrayList;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * RCHFLW-298: o erro de um passo de LLM é o corpo HTTP do provedor, com o {@code user_id} da conta OpenRouter da
 * plataforma. Além do banner do trace, ele chegava cru ao chat: no desfecho de uma conversa ligada a um fluxo e na
 * resposta gerada direto pelo modelo, na conversa sem fluxo.
 */
@DisplayName("Conversa: falha do provedor de LLM no chat em frase legível, sem o user_id (RCHFLW-298)")
class FalhaDoProvedorNoChatTest {

    private static final String CORPO_OPENROUTER = "{\"error\":{\"message\":\"qa10-g6/modelo-que-nao-existe is not "
            + "a valid model ID\",\"code\":400},\"user_id\":\"user_314F4GOabcdefXYZ\"}";
    private static final String LEGIVEL = "O provedor do modelo recusou a chamada (HTTP 400, requisição inválida): "
            + "qa10-g6/modelo-que-nao-existe is not a valid model ID";

    /** Registry que guarda cada evento publicado. */
    private static final class RegistryQueAnota extends EventStreamRegistry {
        final List<ArchflowEvent> eventos = new CopyOnWriteArrayList<>();

        @Override
        public int broadcast(String channel, ArchflowEvent event) {
            eventos.add(event);
            return super.broadcast(channel, event);
        }
    }

    private RegistryQueAnota registry;
    private ConversationService service;
    private LLMConfigResolver resolver;
    private ConversationReplyService reply;
    private ConversationResumeService resume;

    @BeforeEach
    void monta() {
        registry = new RegistryQueAnota();
        service = new DefaultConversationService(
                new ConversationManager(Duration.ofMinutes(30), new InMemorySuspendedConversationStore()));
        resolver = mock(LLMConfigResolver.class);
        reply = new ConversationReplyService(service, registry,
                resolver, new ResolvedLLMConfig("test", "m", 0.0, 256, 30, Map.of()));
        resume = new ConversationResumeService(new ConversationControllerImpl(service,
                InMemoryFormRegistry.withTemplates()), service, reply, mock(ApprovalQueueService.class),
                new InMemoryWorkflowRuntimeStore(), registry);
    }

    @AfterEach
    void desmonta() {
        registry.shutdown();
    }

    private String ultimaFala(String conversationId) {
        List<ConversationMessage> falas = service.getMessages(conversationId);
        assertThat(falas).isNotEmpty();
        return falas.get(falas.size() - 1).content();
    }

    @Test
    @DisplayName("o fluxo termina FAILED com o erro do passo de LLM")
    void resultadoComFalha() {
        FlowResult resultado = mock(FlowResult.class);
        when(resultado.getStatus()).thenReturn(ExecutionStatus.FAILED);
        when(resultado.getErrors()).thenReturn(List.of(ExecutionError.of("ERR",
                "dev.langchain4j.exception.InvalidRequestException: " + CORPO_OPENROUTER,
                ExecutionErrorType.EXECUTION)));

        resume.deliverRun("conv-1", "qa8-cliente", "exec-1", resultado, null, false);

        assertThat(ultimaFala("conv-1")).isEqualTo("A execução exec-1 terminou com FAILED: " + LEGIVEL)
                .doesNotContain("user_");
    }

    @Test
    @DisplayName("conversa sem fluxo: a geração direta pelo modelo falha com o corpo do provedor")
    void geracaoDireta() {
        ResolvedLLMConfig config = new ResolvedLLMConfig("test", "m", 0.0, 256, 30, Map.of());
        when(resolver.resolve(any())).thenReturn(config);
        ChatModel modelo = mock(ChatModel.class);
        when(modelo.chat(anyString())).thenThrow(new RuntimeException(
                "dev.langchain4j.exception.InvalidRequestException: " + CORPO_OPENROUTER));
        when(resolver.resolveModel(any())).thenReturn(modelo);

        reply.reply("conv-3", "qa8-cliente");

        assertThat(registry.eventos).filteredOn(e -> e.getType() == ArchflowEventType.ERROR).singleElement()
                .satisfies(e -> assertThat(String.valueOf(e.getData().get("message")))
                        .isEqualTo("Falha ao gerar resposta: " + LEGIVEL)
                        .doesNotContain("user_"));
    }

    @Test
    @DisplayName("a execução lança com o corpo do provedor na causa")
    void excecao() {
        resume.deliverRun("conv-2", "qa8-cliente", "exec-2", null,
                new CompletionException(new RuntimeException(CORPO_OPENROUTER)), true);

        assertThat(ultimaFala("conv-2")).isEqualTo("A execução exec-2 falhou ao continuar: " + LEGIVEL)
                .doesNotContain("user_");
    }
}
