package br.com.archflow.conversation.service;

import br.com.archflow.conversation.domain.Conversation;
import br.com.archflow.conversation.form.FormData;
import br.com.archflow.conversation.message.ConversationMessage;
import br.com.archflow.conversation.state.SuspendedConversation;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Service layer for conversation management.
 * Wraps ConversationManager with message tracking and additional business logic.
 */
public interface ConversationService {

    SuspendedConversation suspend(String conversationId, String workflowId, FormData form);

    SuspendedConversation suspend(String conversationId, String workflowId,
                                   String executionId, FormData form, Duration timeout, Map<String, Object> context);

    Optional<SuspendedConversation> resume(String resumeToken, Map<String, Object> formData);

    Optional<SuspendedConversation> getByToken(String resumeToken);

    Optional<SuspendedConversation> getById(String conversationId);

    /**
     * O registro durável da conversa (dono, status, criação), em qualquer tenant — quem responde a uma
     * requisição confere o tenant dele. Vazio para uma conversa sem nenhuma mensagem.
     */
    Optional<Conversation> getRecord(String conversationId);

    /**
     * Liga a conversa a um fluxo ({@code null} desliga): cada fala do usuário passa a executá-lo. A conversa precisa
     * já ter registro (uma mensagem); quem liga confere antes o tenant e o fluxo.
     *
     * @return o registro atualizado
     * @throws IllegalArgumentException conversa sem registro
     */
    Conversation linkWorkflow(String conversationId, String workflowId);

    /**
     * Cancela a conversa — suspensa ou ativa — e a marca como cancelada no registro.
     *
     * @return {@code false} se a conversa não existe
     */
    boolean cancel(String conversationId);

    /**
     * Retira o formulário que a conversa espera — o que o envio continuaria acabou sem ele (aprovação
     * recusada ou expirada, execução parada). Quem retira avisa a conversa.
     *
     * @return o estado retirado, ou vazio se a conversa não esperava um formulário
     */
    Optional<SuspendedConversation> withdrawForm(String conversationId);

    void addMessage(ConversationMessage message);

    List<ConversationMessage> getMessages(String conversationId);

    /**
     * Ids das conversas do tenant, mais as suspensas de qualquer tenant (a de uma suspensão sem mensagem
     * ainda não tem registro) — quem lista confere o dono de cada uma.
     */
    List<String> listConversationIds(String tenantId);

    List<SuspendedConversation> getActiveConversations();

    /**
     * As conversas que esperam um formulário, mesmo as que já passaram do próprio prazo e ainda não foram limpas
     * (RCHFLW-303). A {@link #getActiveConversations()} as deixa de fora; quem encerra a espera de uma execução precisa
     * delas: a conversa de um nó Formulário é suspensa antes do pedido da execução e vence alguns milissegundos antes
     * dele, então a varredura do prazo da execução já não a encontrava "ativa" e o chat aberto nunca era avisado.
     */
    List<SuspendedConversation> getWaitingConversations();

    int cleanupExpired();
}
