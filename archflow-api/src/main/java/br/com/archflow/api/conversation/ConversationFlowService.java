package br.com.archflow.api.conversation;

import br.com.archflow.api.flow.RunInputSeeding;
import br.com.archflow.api.web.workflow.SpringWorkflowCrudController;
import br.com.archflow.api.web.workflow.WorkflowRuntimeStore;
import br.com.archflow.conversation.domain.Conversation;
import br.com.archflow.conversation.service.ConversationService;
import br.com.archflow.model.engine.ExecutionKeys;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;

/**
 * Conversa ligada a um fluxo: cada fala do usuário executa o fluxo e a saída dele volta ao chat como a fala do
 * assistente. A conversa sem fluxo continua respondendo pelo agente ({@link ConversationReplyService}).
 *
 * <p>O vínculo é da conversa, escolhido ao criá-la, e fica no registro durável dela
 * ({@link Conversation#workflowId()}). A execução é a mesma do {@code POST /api/workflows/{id}/execute}
 * ({@link SpringWorkflowCrudController#startRun}) — versão em produção, registro na tela de Execuções, auditoria —,
 * no tenant da conversa, com a entrada {@code {conversationId, input: <texto>}}: {@code ${input}} é a fala, e um nó
 * Formulário encontra a conversa em que pedir os dados. Quem entrega o desfecho ao chat é o mesmo que entrega o da
 * execução retomada pelo formulário ({@link ConversationResumeService#deliverRun}), então uma execução que para num
 * Formulário e termina depois do envio responde no chat pelo caminho da retomada.</p>
 */
@Service
public class ConversationFlowService {

    private static final Logger log = LoggerFactory.getLogger(ConversationFlowService.class);

    private final ConversationService conversations;
    private final WorkflowRuntimeStore store;
    private final SpringWorkflowCrudController workflows;
    private final ConversationReplyService replies;
    private final ConversationResumeService resumes;

    public ConversationFlowService(ConversationService conversations,
                                   WorkflowRuntimeStore store,
                                   SpringWorkflowCrudController workflows,
                                   ConversationReplyService replies,
                                   ConversationResumeService resumes) {
        this.conversations = Objects.requireNonNull(conversations, "conversations");
        this.store = Objects.requireNonNull(store, "store");
        this.workflows = Objects.requireNonNull(workflows, "workflows");
        this.replies = Objects.requireNonNull(replies, "replies");
        this.resumes = Objects.requireNonNull(resumes, "resumes");
    }

    /** O fluxo a que a conversa está ligada, ou vazio na conversa sem fluxo. */
    public Optional<String> linkedWorkflow(String conversationId) {
        return conversations.getRecord(conversationId).map(Conversation::workflowId);
    }

    /**
     * O nome do fluxo no tenant, para mostrar o vínculo; {@code null} quando o fluxo não existe mais nele (apagado)
     * — quem mostra diz isso, em vez de um link que leva a um 404.
     */
    public String workflowName(String tenantId, String workflowId) {
        Map<String, Object> workflow = workflowId == null ? null : store.getWorkflow(tenantId, workflowId);
        if (workflow == null) {
            return null;
        }
        Object name = workflow.get("metadata") instanceof Map<?, ?> metadata ? metadata.get("name") : null;
        return name != null && !name.toString().isBlank() ? name.toString() : workflowId;
    }

    /**
     * Confere, antes de criar a conversa, o fluxo escolhido: precisa existir no tenant de quem cria. Recusar aqui, e
     * não na primeira fala, evita uma conversa nascida presa a um fluxo que ela nunca poderia executar.
     *
     * @throws IllegalArgumentException fluxo de outro tenant ou inexistente
     */
    public void requireWorkflow(String tenantId, String workflowId) {
        if (store.getWorkflow(tenantId, workflowId) == null) {
            throw new IllegalArgumentException("Fluxo não encontrado neste tenant: " + workflowId);
        }
    }

    /** Liga a conversa (já registrada) ao fluxo. */
    public void link(String conversationId, String workflowId) {
        conversations.linkWorkflow(conversationId, workflowId);
    }

    /**
     * Executa o fluxo da conversa com a fala do usuário, já gravada, e entrega o desfecho ao chat quando a execução
     * terminar — assíncrono, como o {@code /execute}. Nada aqui lança: um fluxo que não existe mais ou não pôde ser
     * iniciado vira uma fala de erro no chat, e a conversa continua aberta.
     */
    public void runAsync(String conversationId, String tenantId, String workflowId, String text) {
        Map<String, Object> input = new LinkedHashMap<>();
        input.put(ExecutionKeys.CONVERSATION_ID, conversationId);
        input.put(RunInputSeeding.INPUT_KEY, text == null ? RunInputSeeding.NO_INPUT : text);
        SpringWorkflowCrudController.StartedRun run;
        try {
            run = workflows.startRun(tenantId, workflowId, input);
        } catch (RuntimeException e) {
            log.warn("Conversa {}: o fluxo {} não pôde ser iniciado: {}", conversationId, workflowId, e.toString());
            replies.publishFailure(conversationId, tenantId, "O fluxo " + workflowId
                    + " ligado a esta conversa não pôde ser iniciado: "
                    + (e.getMessage() != null ? e.getMessage() : e.toString()));
            return;
        }
        if (run == null) {
            replies.publishFailure(conversationId, tenantId, "O fluxo " + workflowId + " ligado a esta conversa "
                    + "não existe mais neste tenant (foi apagado?). A mensagem ficou no histórico, mas não foi "
                    + "processada; abra uma conversa nova com outro fluxo.");
            return;
        }
        log.info("Conversa {}: fala do usuário executa o fluxo {} (execução {})", conversationId, workflowId,
                run.executionId());
        run.outcome().whenComplete((result, err) ->
                resumes.deliverRun(conversationId, tenantId, run.executionId(), result, err, false));
    }
}
