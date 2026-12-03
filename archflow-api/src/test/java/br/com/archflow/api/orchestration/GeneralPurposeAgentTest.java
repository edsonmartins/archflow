package br.com.archflow.api.orchestration;

import br.com.archflow.agent.orchestration.CatalogAgentWorker;
import br.com.archflow.api.flow.CatalogComponents;
import br.com.archflow.langchain4j.provider.DefaultLLMConfigResolver;
import br.com.archflow.langchain4j.provider.LLMConfigResolver;
import br.com.archflow.langchain4j.provider.LLMProviderHub;
import br.com.archflow.langchain4j.provider.LLMResolutionRequest;
import br.com.archflow.model.ai.domain.Result;
import br.com.archflow.model.ai.domain.Task;
import br.com.archflow.model.config.ResolvedLLMConfig;
import br.com.archflow.model.engine.DefaultExecutionContext;
import br.com.archflow.model.engine.ExecutionContext;
import br.com.archflow.model.engine.ModelUsageListener;
import br.com.archflow.plugin.api.catalog.DefaultComponentCatalog;
import dev.langchain4j.data.message.AiMessage;
import dev.langchain4j.data.message.ChatMessage;
import dev.langchain4j.data.message.SystemMessage;
import dev.langchain4j.data.message.UserMessage;
import dev.langchain4j.memory.chat.MessageWindowChatMemory;
import dev.langchain4j.model.chat.ChatModel;
import dev.langchain4j.model.chat.request.ChatRequest;
import dev.langchain4j.model.chat.response.ChatResponse;
import dev.langchain4j.model.output.TokenUsage;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** RCHFLW-113: o agente genérico resolve a subtarefa com o LLM da plataforma. */
@DisplayName("Agente genérico com LLM")
class GeneralPurposeAgentTest {

    /** ChatModel falso: guarda as mensagens e responde um texto fixo, com uso informado. */
    static final class FakeChatModel implements ChatModel {
        final List<List<ChatMessage>> calls = new CopyOnWriteArrayList<>();
        private final String answer;

        FakeChatModel(String answer) {
            this.answer = answer;
        }

        @Override
        public ChatResponse doChat(ChatRequest request) {
            calls.add(request.messages());
            return ChatResponse.builder()
                    .aiMessage(AiMessage.from(answer))
                    .tokenUsage(new TokenUsage(30, 12))
                    .build();
        }
    }

    private final ResolvedLLMConfig platform = new ResolvedLLMConfig("openai", "gpt-4o-mini", 0.2, 512, 30,
            Map.of("apiKey", "sk-plataforma"));
    private LLMConfigResolver resolver;
    private final List<LLMResolutionRequest> requests = new CopyOnWriteArrayList<>();
    private FakeChatModel model;
    private ExecutionContext ctx;
    private final List<String> usage = new CopyOnWriteArrayList<>();

    @BeforeEach
    void setUp() {
        resolver = mock(LLMConfigResolver.class);
        model = new FakeChatModel("Os três fornecedores cobram R$ 2,10, R$ 2,35 e R$ 1,98 por kg.");
        when(resolver.resolveModel(any())).thenAnswer(inv -> {
            requests.add(inv.getArgument(0));
            return model;
        });
        when(resolver.resolve(any())).thenReturn(platform);
        ctx = new DefaultExecutionContext("acme", "orchestrator", "exec-1",
                MessageWindowChatMemory.builder().maxMessages(20).build());
        ModelUsageListener listener =
                (provider, label, in, out) -> usage.add(provider + "|" + label + "|" + in + "|" + out);
        ctx.set(ModelUsageListener.CONTEXT_KEY, listener);
    }

    @Test
    @DisplayName("resolve a subtarefa e devolve o texto do modelo, não um plano")
    void solvesTheSubtaskAndReturnsTheModelsText() {
        GeneralPurposeAgent agent = new GeneralPurposeAgent(resolver, platform);

        Result result = agent.executeTask(
                Task.of("solve", Map.of("description", "Levantar o preço por kg de cada fornecedor")), ctx);

        assertThat(result.success()).isTrue();
        assertThat(result.output()).isEqualTo("Os três fornecedores cobram R$ 2,10, R$ 2,35 e R$ 1,98 por kg.");
        assertThat(model.calls).singleElement().satisfies(messages -> {
            assertThat(messages).hasSize(2);
            assertThat(messages.get(0)).isInstanceOfSatisfying(SystemMessage.class,
                    m -> assertThat(m.text()).contains("Do not return a plan"));
            assertThat(messages.get(1)).isInstanceOfSatisfying(UserMessage.class,
                    m -> assertThat(m.singleText()).isEqualTo("Levantar o preço por kg de cada fornecedor"));
        });
    }

    @Test
    @DisplayName("resolve o modelo para o tenant do contexto e conta o uso como o planejador")
    void resolvesForTheTenantAndReportsUsage() {
        Result result = new GeneralPurposeAgent(resolver, platform)
                .executeTask(Task.of("solve", Map.of("description", "x")), ctx);

        assertThat(requests).singleElement().satisfies(r -> assertThat(r.tenantId()).isEqualTo("acme"));
        assertThat(usage).containsExactly("openai|openai/gpt-4o-mini|30|12");
        // O total volta ao worker, que o debita no orçamento da orquestração.
        assertThat(result.metadata()).containsEntry("tokensUsed", 42L);
    }

    @Test
    @DisplayName("resposta vazia é falha, com o gasto junto")
    void anEmptyAnswerIsAFailure() {
        model = new FakeChatModel(" ");

        Result result = new GeneralPurposeAgent(resolver, platform)
                .executeTask(Task.of("solve", Map.of("description", "x")), ctx);

        assertThat(result.success()).isFalse();
        assertThat(result.messages()).containsExactly("o modelo não devolveu texto");
        assertThat(result.metadata()).containsEntry("tokensUsed", 42L);
    }

    @Test
    @DisplayName("roda pelo caminho do gatilho: operação padrão e texto puro")
    void runsThroughTheTriggerPathWithTheDefaultOperation() throws Exception {
        Object out = CatalogComponents.invoke(new GeneralPurposeAgent(resolver, platform), null, Map.of(),
                "Resumir as condições de pagamento", ctx);

        assertThat(out).isInstanceOfSatisfying(Result.class, r -> assertThat(r.success()).isTrue());
        assertThat(model.calls).singleElement().satisfies(messages -> assertThat(messages.get(1))
                .isInstanceOfSatisfying(UserMessage.class,
                        m -> assertThat(m.singleText()).isEqualTo("Resumir as condições de pagamento")));
    }

    @Test
    @DisplayName("declara-se o agente de propósito geral do roteamento")
    void declaresItselfTheRoutingFallback() {
        var md = new GeneralPurposeAgent(resolver, platform).getMetadata();

        assertThat(md.id()).isEqualTo(GeneralPurposeAgent.COMPONENT_ID);
        assertThat(md.properties())
                .containsEntry(CatalogAgentWorker.ROUTING_ROLE, CatalogAgentWorker.ROLE_FALLBACK);
        assertThat(md.keywords()).isEmpty();
    }

    // ── Disponibilidade: só entra no catálogo com LLM e chave ─────────────────────────────────────────

    @Test
    @DisplayName("com chave da plataforma, entra no catálogo")
    void withAPlatformKeyItIsRegistered() {
        var catalog = new DefaultComponentCatalog();
        LLMConfigResolver real = new DefaultLLMConfigResolver(LLMProviderHub.getInstance());

        assertThat(GeneralPurposeAgent.registerIfAvailable(catalog, real, platform)).isTrue();
        assertThat(catalog.getComponent(GeneralPurposeAgent.COMPONENT_ID)).isPresent();
    }

    @Test
    @DisplayName("sem chave, fica fora do catálogo — não é oferecido nem roteado")
    void withoutAKeyItIsNotRegistered() {
        var catalog = new DefaultComponentCatalog();
        LLMConfigResolver real = new DefaultLLMConfigResolver(LLMProviderHub.getInstance());
        ResolvedLLMConfig semChave = new ResolvedLLMConfig("openai", "gpt-4o-mini", 0.2, 512, 30, Map.of());

        assertThat(GeneralPurposeAgent.registerIfAvailable(catalog, real, semChave)).isFalse();
        assertThat(catalog.getComponent(GeneralPurposeAgent.COMPONENT_ID)).isEmpty();
        assertThat(catalog.listComponents()).isEmpty();
    }

    @Test
    @DisplayName("sem resolver (deployment sem LLM), não registra")
    void withoutAResolverItIsNotRegistered() {
        var catalog = new DefaultComponentCatalog();

        assertThat(GeneralPurposeAgent.registerIfAvailable(catalog, null, platform)).isFalse();
        assertThat(catalog.listComponents()).isEmpty();
    }
}
