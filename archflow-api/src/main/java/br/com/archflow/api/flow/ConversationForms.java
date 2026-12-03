package br.com.archflow.api.flow;

import br.com.archflow.conversation.form.FormData;

import java.time.Duration;

/**
 * O que o nó Formulário ({@link FormStep}) precisa da conversa (RCHFLW-253): suspendê-la com o formulário, mostrá-lo
 * no chat e desfazer a suspensão quando a execução não chegou a esperar.
 *
 * <p>Interface, e não o serviço da conversa direto, pelo mesmo motivo do {@code Supplier<FlowEngine>} do
 * {@link HumanApprovalStep}: quem implementa (o {@code ConversationResumeService}) depende da fila de aprovações, que
 * depende do motor, que depende desta fábrica — uma injeção direta fecharia o ciclo.</p>
 */
public interface ConversationForms {

    /**
     * Confere a conversa e a suspende à espera de {@code form}, ligada a {@code executionId}. Ainda não publica o
     * formulário no chat: ver {@link #announce}.
     *
     * @param timeout o prazo próprio do nó ({@code formTimeoutMinutes}); {@code null}, o global das aprovações. A
     *                conversa espera o mesmo prazo que a execução — nem expira antes, deixando a execução esperando
     *                um formulário que ninguém vê, nem continua aberta depois que a execução foi recusada
     * @return o token de retomada
     * @throws IllegalArgumentException conversa que não existe no tenant
     * @throws IllegalStateException    conversa cancelada ou que já espera outro formulário
     */
    String suspend(String tenantId, String conversationId, String executionId, FormData form, Duration timeout);

    /** Publica no chat o formulário que a conversa espera — só depois que a execução já espera o envio dele. */
    void announce(String tenantId, String conversationId);

    /** Desfaz a suspensão (a execução não chegou a esperar o formulário), avisando a conversa com {@code reason}. */
    void withdraw(String conversationId, String reason);
}
