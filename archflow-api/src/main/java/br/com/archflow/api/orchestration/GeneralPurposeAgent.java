package br.com.archflow.api.orchestration;

import br.com.archflow.agent.orchestration.CatalogAgentWorker;
import br.com.archflow.langchain4j.provider.LLMConfigResolver;
import br.com.archflow.langchain4j.provider.LLMProvider;
import br.com.archflow.langchain4j.provider.LLMResolutionRequest;
import br.com.archflow.langchain4j.provider.ProviderEndpoint;
import br.com.archflow.model.ai.AIAgent;
import br.com.archflow.model.ai.domain.Action;
import br.com.archflow.model.ai.domain.Decision;
import br.com.archflow.model.ai.domain.Goal;
import br.com.archflow.model.ai.domain.Result;
import br.com.archflow.model.ai.domain.Task;
import br.com.archflow.model.ai.metadata.ComponentMetadata;
import br.com.archflow.model.ai.type.ComponentType;
import br.com.archflow.model.config.ResolvedLLMConfig;
import br.com.archflow.model.engine.ExecutionContext;
import br.com.archflow.plugin.api.catalog.ComponentCatalog;
import br.com.archflow.plugin.api.spi.ComponentInputs;
import dev.langchain4j.data.message.SystemMessage;
import dev.langchain4j.data.message.UserMessage;
import dev.langchain4j.model.chat.ChatModel;
import dev.langchain4j.model.chat.response.ChatResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/**
 * Agente de propósito geral: resolve uma tarefa em texto livre com o LLM padrão da plataforma
 * (RCHFLW-113).
 *
 * <p>Os quatro agentes embutidos são de demonstração — heurísticos, sem LLM, devolvem um modelo fixo de
 * passos —, e o verificador da orquestração dinâmica (com LLM) os rejeita sempre: o Workflow Dinâmico
 * terminava com "0 confirmados", e a subtarefa que nenhum deles casava dava "no agent matched subtask".
 * Este agente é o sub-agente de propósito geral do roteamento ({@link CatalogAgentWorker#ROLE_FALLBACK}):
 * escolhido quando nenhum agente especializado casa, acima dos de demonstração.</p>
 *
 * <p>O modelo é resolvido a cada tarefa pelo mesmo caminho do {@link DynamicWorkflowService} — o
 * {@link LLMConfigResolver} do provider-hub com o default da plataforma e o tenant do contexto (chave do
 * tenant, modelos permitidos). O uso vai ao {@code ModelUsageListener} do contexto, como no planejador, e
 * o total volta em {@code tokensUsed} para o orçamento da orquestração.</p>
 *
 * <p>Só entra no catálogo quando há LLM utilizável ({@link #registerIfAvailable}): sem chave, ele não é
 * oferecido nem roteado, e nada vira falha nova onde hoje há agente de demonstração.</p>
 *
 * <p>Não há conteúdo não confiável a cercar aqui: a entrada é a subtarefa que o planejador escreveu a
 * partir do objetivo do usuário, e o agente não lê variáveis, tools nem contexto recuperado.</p>
 */
public final class GeneralPurposeAgent implements AIAgent {

    private static final Logger log = LoggerFactory.getLogger(GeneralPurposeAgent.class);

    public static final String COMPONENT_ID = "general-agent";
    static final String VERSION = "1.0.0";
    static final String TASK_TYPE = "solve";
    static final String OPERATION = "executeTask";

    /** Curto de propósito: resolver e devolver o resultado — o que os agentes de demonstração não fazem. */
    static final String SYSTEM_PROMPT = """
            You are a general-purpose agent working on one task, often a subtask of a larger goal.
            Solve the task directly and return the result itself: the answer, the content, the analysis \
            or the data asked for. Do not return a plan, a list of steps or a description of what you \
            would do. If something essential is missing, give the best result you can and say briefly \
            what is missing. Answer in the language of the task.""";

    private final LLMConfigResolver resolver;
    private final ResolvedLLMConfig platformDefault;

    public GeneralPurposeAgent(LLMConfigResolver resolver, ResolvedLLMConfig platformDefault) {
        this.resolver = Objects.requireNonNull(resolver, "resolver");
        this.platformDefault = Objects.requireNonNull(platformDefault, "platformDefault");
    }

    /**
     * Registra o agente no catálogo quando a plataforma tem LLM utilizável; senão não registra e diz por
     * quê no log.
     *
     * @return se registrou
     */
    public static boolean registerIfAvailable(ComponentCatalog catalog, LLMConfigResolver resolver,
                                              ResolvedLLMConfig platformDefault) {
        if (catalog == null || resolver == null || platformDefault == null) {
            return false;
        }
        GeneralPurposeAgent agent = new GeneralPurposeAgent(resolver, platformDefault);
        if (!agent.isAvailable()) {
            log.info("Agente genérico ({}) fora do catálogo: a plataforma não tem LLM com chave "
                    + "(archflow.llm.api-key / archflow.llm.keys)", COMPONENT_ID);
            return false;
        }
        catalog.register(agent);
        log.info("Agente genérico ({}) registrado: sub-agente de propósito geral da orquestração", COMPONENT_ID);
        return true;
    }

    /**
     * Se o LLM padrão da plataforma é utilizável: provider resolvido e, quando ele exige chave, uma chave
     * pela mesma cadeia do modelo. Qualquer falha na resolução conta como "não".
     */
    boolean isAvailable() {
        try {
            LLMResolutionRequest request = LLMResolutionRequest.builder(platformDefault).build();
            ResolvedLLMConfig resolved = resolver.resolve(request);
            String provider = resolved == null ? null : resolved.provider();
            if (provider == null || provider.isBlank()) {
                return false;
            }
            if (LLMProvider.fromId(provider).map(p -> !p.requiresApiKey()).orElse(false)) {
                return true;
            }
            return resolver.resolveEndpoint(request)
                    .map(ProviderEndpoint::apiKey)
                    .filter(key -> !key.isBlank())
                    .isPresent();
        } catch (RuntimeException e) {
            log.debug("LLM da plataforma não resolvido para o agente genérico: {}", e.getMessage());
            return false;
        }
    }

    @Override
    public void initialize(Map<String, Object> config) {
        // Sem configuração própria: o modelo é o da plataforma, resolvido por tenant a cada tarefa.
    }

    @Override
    public ComponentMetadata getMetadata() {
        return new ComponentMetadata(
                COMPONENT_ID,
                "General Agent (LLM)",
                "General-purpose agent: solves a free-text task with the platform's default LLM and returns "
                        + "the result. Fallback of the dynamic orchestration when no specialized agent matches",
                ComponentType.AGENT,
                VERSION,
                Set.of("general-purpose"),
                List.of(new ComponentMetadata.OperationMetadata(
                        OPERATION, "Execute Task", "Solve a task with the LLM and return the result",
                        List.of(new ComponentMetadata.ParameterMetadata("task", "object", "Task to solve", true)),
                        List.of(new ComponentMetadata.ParameterMetadata("result", "string", "Result", true)))),
                Map.of(
                        CatalogAgentWorker.ROUTING_ROLE, CatalogAgentWorker.ROLE_FALLBACK,
                        // Operação de um gatilho/nó que não escolhe nenhuma.
                        "defaultOperation", OPERATION),
                Set.of("agent", "llm", "general"),
                // Sem palavras-chave: não disputa o ranking, é escolhido quando nenhum especializado casa.
                Set.of());
    }

    @Override
    public Object execute(String operation, Object input, ExecutionContext context) {
        if (!OPERATION.equals(operation)) {
            throw new IllegalArgumentException("Unsupported operation: " + operation + "; operações: " + OPERATION);
        }
        return executeTask(ComponentInputs.task(input, TASK_TYPE, "description"), context);
    }

    @Override
    public List<String> supportedTaskTypes() {
        return List.of(TASK_TYPE);
    }

    @Override
    public Result executeTask(Task task, ExecutionContext context) {
        String text = textOf(task);
        if (text == null) {
            return Result.failure("a tarefa não tem texto (description, request ou query)");
        }
        LLMResolutionRequest request = LLMResolutionRequest.builder(platformDefault)
                .tenantId(context == null ? null : context.getTenantId())
                .build();
        ChatModel model = resolver.resolveModel(request);
        ChatResponse response = DynamicWorkflowService.meteredChat(model, context, configForUsage(request),
                List.of(SystemMessage.from(SYSTEM_PROMPT), UserMessage.from(text)));
        String answer = response.aiMessage() == null ? null : response.aiMessage().text();
        Map<String, Object> metadata = new LinkedHashMap<>();
        metadata.put("agent", COMPONENT_ID);
        Long total = DynamicWorkflowService.totalTokens(response);
        if (total != null) {
            metadata.put("tokensUsed", total);
        }
        if (answer == null || answer.isBlank()) {
            // Resposta vazia não é resultado: chegaria ao verificador como "". O gasto vai junto.
            return new Result(false, null, metadata, List.of("o modelo não devolveu texto"));
        }
        return new Result(true, answer, metadata, List.of());
    }

    @Override
    public Decision makeDecision(ExecutionContext context) {
        return new Decision("solve", "general-purpose agent: solves the task it receives", 1.0, List.of());
    }

    @Override
    public List<Action> planActions(Goal goal, ExecutionContext context) {
        // Não planeja: resolve. Uma única ação, a própria tarefa.
        String description = goal == null ? null : goal.description();
        return List.of(Action.of(TASK_TYPE, description == null ? "" : description));
    }

    @Override
    public void shutdown() {
        // Nada a liberar: o modelo é do provider-hub.
    }

    private static String textOf(Task task) {
        if (task == null || task.parameters() == null) {
            return null;
        }
        for (String key : List.of("description", "request", "query", "input", "text")) {
            Object value = task.parameters().get(key);
            if (value != null && !value.toString().isBlank()) {
                return value.toString();
            }
        }
        return null;
    }

    /** A configuração resolvida, só para o rótulo do uso; sem ela o uso sai sem modelo, que é honesto. */
    private ResolvedLLMConfig configForUsage(LLMResolutionRequest request) {
        try {
            return resolver.resolve(request);
        } catch (RuntimeException e) {
            return null;
        }
    }
}
