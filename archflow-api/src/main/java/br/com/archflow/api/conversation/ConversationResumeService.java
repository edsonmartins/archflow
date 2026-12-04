package br.com.archflow.api.conversation;

import br.com.archflow.agent.streaming.ArchflowDomain;
import br.com.archflow.agent.streaming.ArchflowEvent;
import br.com.archflow.agent.streaming.ArchflowEventType;
import br.com.archflow.agent.streaming.EventStreamRegistry;
import br.com.archflow.api.approval.impl.ApprovalQueueService;
import br.com.archflow.api.conversation.dto.ConversationResponse;
import br.com.archflow.api.conversation.dto.ResumeRequest;
import br.com.archflow.api.flow.ConversationForms;
import br.com.archflow.api.flow.ErroDoProvedorLegivel;
import br.com.archflow.api.web.conversation.SpringConversationController;
import br.com.archflow.api.web.workflow.WorkflowRuntimeStore;
import br.com.archflow.conversation.domain.Conversation;
import br.com.archflow.conversation.form.FormData;
import br.com.archflow.conversation.message.ConversationMessage;
import br.com.archflow.conversation.service.ConversationService;
import br.com.archflow.conversation.state.SuspendedConversation;
import br.com.archflow.model.error.ExecutionError;
import br.com.archflow.model.enums.ExecutionStatus;
import br.com.archflow.model.flow.FlowResult;
import br.com.archflow.model.tenant.DefaultTenant;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.stream.Collectors;

/**
 * Liga a conversa suspensa à execução que ela espera: valida a execução na suspensão, publica o
 * formulário no stream do chat e, no envio, continua a execução com os dados e entrega a resposta.
 *
 * <p>Antes a retomada só trocava o status para RESUMED e gravava "Form submitted: ...": nenhum fluxo
 * continuava, nenhuma resposta era gerada, e o evento de suspensão ia para uma lista de assinantes
 * vazia, então o chat também nunca recebia o formulário pelo stream (RCHFLW-67).
 *
 * <p>Com {@code executionId}, a execução tem de estar parada num nó de aprovação: é o único ponto em
 * que o motor recebe dados de fora e continua (o envio aprova o portão com os dados do formulário,
 * pelo mesmo caminho da fila de aprovações). A resposta é a saída do fluxo. Sem {@code executionId},
 * não há fluxo a continuar e quem responde é o agente da conversa ({@link ConversationReplyService}),
 * com o formulário enviado no histórico.
 *
 * <p>Tudo pelo tenant da requisição, resolvido no servidor — nunca um tenant do corpo.
 *
 * <p>É também quem o nó Formulário de um fluxo usa para pôr a conversa à espera ({@link ConversationForms},
 * RCHFLW-253). A suspensão pelo nó e o envio ({@link #resume}) se excluem pelo mesmo monitor: num fluxo com dois
 * formulários seguidos, o segundo só suspende a conversa depois que o envio do primeiro a marcou como retomada — sem
 * isso, a retomada do primeiro encontrava a conversa já presa ao segundo e respondia erro a quem enviou.</p>
 */
@Service
public class ConversationResumeService implements ConversationForms {

    private static final Logger log = LoggerFactory.getLogger(ConversationResumeService.class);

    private final ConversationController conversations;
    private final ConversationService conversationService;
    private final ConversationReplyService replies;
    private final ApprovalQueueService approvals;
    private final WorkflowRuntimeStore executions;
    private final EventStreamRegistry registry;

    public ConversationResumeService(ConversationController conversations,
                                     ConversationService conversationService,
                                     ConversationReplyService replies,
                                     ApprovalQueueService approvals,
                                     WorkflowRuntimeStore executions,
                                     EventStreamRegistry registry) {
        this.conversations = Objects.requireNonNull(conversations, "conversations");
        this.conversationService = Objects.requireNonNull(conversationService, "conversationService");
        this.replies = Objects.requireNonNull(replies, "replies");
        this.approvals = Objects.requireNonNull(approvals, "approvals");
        this.executions = Objects.requireNonNull(executions, "executions");
        this.registry = Objects.requireNonNull(registry, "registry");
        // A recusa e o prazo chegam pela fila, não pela conversa: é dela que vem o aviso para tirar o
        // formulário da conversa que esperava essa execução (RCHFLW-194).
        approvals.aoEncerrarSemAprovacao(this::encerrarEsperas);
    }

    /**
     * Status do registro de uma execução que não volta mais a esperar uma decisão: o envio do formulário
     * não tem mais o que continuar.
     */
    private static final Set<String> TERMINAL = Set.of("COMPLETED", "FAILED", "STOPPED", "CANCELLED");

    /**
     * A execução acabou num portão sem aprovação: cada conversa que esperava o formulário dela perde o
     * formulário e recebe o aviso. Antes ela ficava SUSPENDED, e cada envio mostrava o 409 "não está
     * aguardando uma decisão humana" e devolvia o formulário — o chat travava (RCHFLW-194).
     *
     * <p>As conversas vêm de {@link ConversationService#getWaitingConversations}, e não das "ativas": a conversa de um
     * nó Formulário é suspensa antes do pedido da execução, com o mesmo prazo, e vence alguns milissegundos antes dele.
     * Quando a varredura recusava a execução pelo prazo, a conversa já não contava como ativa, nada era retirado e o
     * chat aberto seguia com o formulário, o campo travado e o selo SUSPENSA até recarregar (RCHFLW-303).</p>
     */
    void encerrarEsperas(String executionId, boolean porPrazo) {
        String motivo;
        if (esperavaFormulario(executionId)) {
            // O nó Formulário não é uma aprovação: quem está no chat nunca viu uma (RCHFLW-303).
            motivo = porPrazo
                    ? "O prazo do formulário da execução " + executionId + " venceu sem envio"
                    : "O formulário da execução " + executionId + " foi recusado";
        } else {
            motivo = porPrazo
                    ? "A aprovação da execução " + executionId + " expirou sem decisão"
                    : "A aprovação da execução " + executionId + " foi recusada";
        }
        for (SuspendedConversation waiting : conversationService.getWaitingConversations()) {
            if (executionId.equals(waiting.getWorkflowExecutionId())) {
                retirarFormulario(waiting.getConversationId(), motivo);
            }
        }
    }

    /**
     * Se a execução parou num nó Formulário — só para escolher a frase do aviso. Sem o estado legível, a frase de
     * aprovação de antes: o aviso e a retirada do formulário importam mais que o nome do nó.
     */
    private boolean esperavaFormulario(String executionId) {
        try {
            return approvals.pausedAtForm(executionId);
        } catch (RuntimeException e) {
            log.debug("Não foi possível ler o tipo do portão da execução {}: {}", executionId, e.getMessage());
            return false;
        }
    }

    /**
     * Tira o formulário da conversa e avisa quem a acompanha: a fala do sistema no histórico e no stream,
     * e o {@code interaction/cancel} que faz o chat aberto retirar o formulário. Nada acontece se a
     * conversa já não esperava (retomada ou cancelada no meio).
     *
     * <p>O tenant é lido do registro depois da retirada, não antes: uma conversa que só existia suspensa
     * (gravada antes da transcrição durável) não tinha registro, e lido antes ele caía no tenant padrão —
     * o aviso ia para o canal errado e o dono perdia a conversa. A retirada cria o registro com o tenant do
     * contexto da suspensão antes de apagá-la.</p>
     */
    private void retirarFormulario(String conversationId, String motivo) {
        if (conversationService.withdrawForm(conversationId).isEmpty()) {
            return;
        }
        String tenantId = DefaultTenant.orDefault(conversationService.getRecord(conversationId)
                .map(br.com.archflow.conversation.domain.Conversation::tenantId).orElse(null));
        replies.publishReply(conversationId, tenantId, ConversationMessage.system(conversationId,
                motivo + ": o formulário foi retirado e esta conversa não continua mais essa execução."));
        announceFormWithdrawn(tenantId, conversationId);
        log.info("Formulário da conversa {} retirado: {}", conversationId, motivo);
    }

    /**
     * Avisa o chat aberto ({@code interaction/cancel}) de que a conversa não espera mais o formulário —
     * cancelada ou com o formulário retirado. Sem isto um segundo visualizador seguia com o formulário na
     * tela e o campo livre travado.
     */
    public void announceFormWithdrawn(String tenantId, String conversationId) {
        ArchflowEvent event = ArchflowEvent.builder()
                .domain(ArchflowDomain.INTERACTION)
                .type(ArchflowEventType.CANCEL)
                .tenantId(tenantId)
                .correlationId(conversationId)
                .executionId(tenantId + ":" + conversationId)
                .data(Map.of("conversationId", conversationId))
                .build();
        registry.broadcast(tenantId + ":" + conversationId, event);
    }

    /**
     * Confere, antes de suspender, a execução que o envio do formulário vai continuar. Falhar aqui, e
     * não no envio, evita uma conversa travada num formulário cujo envio não teria o que retomar.
     *
     * @throws IllegalArgumentException execução ausente no tenant, de outro fluxo, ou {@code workflowId}
     *                                  sem {@code executionId}
     * @throws IllegalStateException    execução que não espera uma decisão humana
     */
    public void validateTarget(String tenantId, String workflowId, String executionId) {
        if (isBlank(executionId)) {
            if (!isBlank(workflowId)) {
                throw new IllegalArgumentException("executionId é obrigatório quando workflowId é informado: "
                        + "o envio do formulário continua uma execução parada num nó de aprovação do fluxo "
                        + workflowId + ", e não inicia uma nova");
            }
            return;
        }
        Map<String, Object> record = executions.getExecution(tenantId, executionId);
        if (record == null) {
            throw new IllegalArgumentException("Execução não encontrada neste tenant: " + executionId);
        }
        String executionWorkflow = record.get("workflowId") == null ? null : record.get("workflowId").toString();
        if (!isBlank(workflowId) && !workflowId.equals(executionWorkflow)) {
            throw new IllegalArgumentException("A execução " + executionId + " é do fluxo " + executionWorkflow
                    + ", não de " + workflowId);
        }
        approvals.requireAwaitingInput(tenantId, executionId);
    }

    /**
     * Publica o formulário no canal da conversa ({@code interaction/form}): o chat aberto passa a
     * mostrá-lo sem recarregar e bloqueia o envio de mensagens livres enquanto a conversa espera.
     *
     * <p>{@code form} vem com as chaves do evento de formulário do protocolo ({@code formId},
     * {@code title}, {@code description}, {@code fields}, como em {@code InteractionEvent.form}), e os
     * campos no formato do {@code formData} do {@code GET /api/conversations/{id}} — o chat monta o
     * mesmo formulário pelos dois caminhos.</p>
     */
    public void announceForm(String tenantId, String conversationId, String resumeToken,
                             Map<String, Object> form) {
        Map<String, Object> data = new LinkedHashMap<>(form);
        data.put("conversationId", conversationId);
        data.put("resumeToken", resumeToken);
        ArchflowEvent event = ArchflowEvent.builder()
                .domain(ArchflowDomain.INTERACTION)
                .type(ArchflowEventType.FORM)
                .tenantId(tenantId)
                .correlationId(conversationId)
                .executionId(tenantId + ":" + conversationId)
                .data(data)
                .build();
        registry.broadcast(tenantId + ":" + conversationId, event);
    }

    /**
     * Envia o formulário: continua a execução (uma vez) e só então marca a conversa como retomada.
     *
     * <p>A ordem importa. O motor consome o pedido de aprovação sob lock, então um segundo envio
     * concorrente é recusado lá; e uma recusa do motor (execução já decidida pela fila, prazo vencido)
     * deixa a conversa esperando, com o erro para quem enviou, em vez de RESUMED sem nada rodando. O
     * {@code synchronized} fecha a janela entre conferir que a conversa espera e retomá-la. O inverso —
     * o motor aceita e a conversa falha ao ser retomada (expirou no meio, o store falhou) — não tem
     * como desfazer o fluxo: a resposta dele ainda é entregue ao chat e o erro diz que não se reenvie.
     *
     * @param responderId quem enviou, resolvido do token — fica gravado como o decisor do portão
     */
    public synchronized ConversationResponse resume(ResumeRequest request, String tenantId, String responderId) {
        SuspendedConversation state = conversationService.getByToken(request.resumeToken())
                .orElseThrow(ConversationController.NotFoundException::formNotAvailable);
        if (state.getStatus() != SuspendedConversation.ConversationStatus.WAITING) {
            throw new IllegalStateException("A conversa " + state.getConversationId()
                    + " não está aguardando o formulário (status " + state.getStatus() + ")");
        }
        String conversationId = state.getConversationId();
        String executionId = state.getWorkflowExecutionId();
        Map<String, Object> formData = request.formData() != null ? request.formData() : Map.of();
        // Antes de qualquer efeito: com execução, o envio APROVA o portão dela. Um formulário vazio
        // pela API aprovava o gate e o fluxo concluía (RCHFLW-184); recusado aqui, a conversa continua
        // esperando e o pedido continua pendente.
        List<String> missing = state.getForm() != null ? state.getForm().missingRequired(formData) : List.of();
        if (!missing.isEmpty()) {
            throw new IllegalArgumentException("Campos obrigatórios do formulário "
                    + state.getForm().getId() + " sem valor: " + String.join(", ", missing));
        }

        CompletableFuture<FlowResult> run = null;
        if (!isBlank(executionId)) {
            String formId = state.getForm() != null ? state.getForm().getId() : null;
            try {
                run = approvals.submitInput(tenantId, executionId, formData, responderId,
                        "Formulário " + formId + " enviado na conversa " + conversationId);
            } catch (IllegalStateException e) {
                String terminal = terminalStatus(tenantId, executionId);
                if (terminal == null) {
                    // A execução ainda pode voltar a esperar (o prazo venceu e a varredura não passou, o
                    // portão é de outro tipo): a conversa continua esperando, com o motivo para quem enviou.
                    throw e;
                }
                // Encerrada de vez — por uma recusa que o aviso da fila não alcançou, pelo Stop, por outra
                // réplica —, o formulário não tem mais o que continuar: devolvê-lo travava o chat.
                retirarFormulario(conversationId, "A execução " + executionId + " terminou com " + terminal);
                throw new IllegalStateException("A execução " + executionId + " terminou com " + terminal
                        + " e não recebe mais este formulário: ele foi retirado da conversa", e);
            }
        }

        ConversationResponse response;
        try {
            response = conversations.resume(request);
        } catch (RuntimeException e) {
            if (run == null) {
                throw e;
            }
            // O motor já consumiu a aprovação e continuou o fluxo com os dados: não há como desfazer.
            // A resposta dele ainda vai ao chat (a fala fica no histórico, que não depende do estado
            // da suspensa), e quem enviou recebe um erro que diz isso — um 404 "token expirado" o
            // faria reenviar um formulário que o fluxo já recebeu.
            run.whenComplete((result, err) -> deliverRun(conversationId, tenantId, executionId, result, err, true));
            log.error("A execução {} continuou com o formulário da conversa {}, mas a conversa não pôde ser "
                    + "marcada como retomada", executionId, conversationId, e);
            throw new IllegalStateException("A execução " + executionId + " continuou com os dados do "
                    + "formulário, mas a conversa " + conversationId + " não pôde ser marcada como retomada ("
                    + messageOf(e) + "). A resposta do fluxo será publicada no chat; não reenvie o "
                    + "formulário.", e);
        }

        if (run != null) {
            // Ligado depois da retomada da conversa: um fluxo que termina na hora não publica a resposta
            // antes do "Form submitted" que a precede.
            run.whenComplete((result, err) -> deliverRun(conversationId, tenantId, executionId, result, err, true));
        } else {
            replies.replyAsync(conversationId, tenantId);
        }
        return response;
    }

    /**
     * Cancela a conversa e, se ela esperava o formulário de um nó {@code form}, encerra a execução parada nele: sem a
     * conversa ninguém mais preenche o formulário, e a execução ficava esperando até o prazo. A recusa vai pelo mesmo
     * caminho do prazo ({@link ApprovalQueueService#rejectFormOfCancelledConversation}), com o motivo "conversa
     * cancelada".
     *
     * <p>No mesmo monitor do {@link #resume}: um envio simultâneo ou vem antes (a execução segue com os dados e o
     * cancelamento só encerra a conversa) ou depois (encontra a conversa cancelada e é recusado). A conversa é
     * cancelada antes da recusa para o aviso da fila ({@link #encerrarEsperas}) não publicar "a aprovação foi
     * recusada" numa conversa que acabou de dizer "cancelada". Uma conversa suspensa por {@code POST /suspend} sem
     * execução, ou ligada a um nó de aprovação comum, só é cancelada, como antes. Idempotente: no segundo cancelamento
     * a conversa já não espera nada.</p>
     */
    public synchronized void cancel(String tenantId, String conversationId) {
        String executionId = conversationService.getById(conversationId)
                .filter(state -> state.getStatus() == SuspendedConversation.ConversationStatus.WAITING)
                .map(SuspendedConversation::getWorkflowExecutionId)
                .filter(id -> !isBlank(id))
                .orElse(null);
        conversations.cancel(conversationId);
        if (executionId != null
                && approvals.rejectFormOfCancelledConversation(tenantId, executionId, conversationId)) {
            log.info("Execução {} encerrada: a conversa {} que esperava o formulário foi cancelada", executionId,
                    conversationId);
        }
    }

    /**
     * A conversa à espera do formulário de um nó de fluxo (RCHFLW-253). Ela precisa existir no tenant da execução — a
     * de outro tenant é "não encontrada", como no {@code POST /suspend} —, não pode estar cancelada nem esperando outro
     * formulário. O prazo é o do nó, quando ele tem um, senão o da fila de aprovações: a execução espera por ele, e a
     * conversa não pode expirar antes e deixar uma execução esperando um formulário que ninguém mais vê.
     */
    @Override
    public synchronized String suspend(String tenantId, String conversationId, String executionId, FormData form,
                                       Duration timeout) {
        String tenant = DefaultTenant.orDefault(tenantId);
        java.util.Optional<Conversation> record = conversationService.getRecord(conversationId);
        java.util.Optional<SuspendedConversation> state = conversationService.getById(conversationId);
        List<ConversationMessage> messages = conversationService.getMessages(conversationId);
        boolean exists = record.isPresent() || state.isPresent() || !messages.isEmpty();
        if (!exists || !tenant.equals(SpringConversationController.ownerOf(record, state, messages))) {
            throw new IllegalArgumentException("Conversa não encontrada neste tenant: " + conversationId);
        }
        if (record.filter(r -> r.status() == Conversation.ConversationStatus.CANCELLED).isPresent()) {
            throw new IllegalStateException("A conversa " + conversationId + " foi cancelada e não recebe formulário");
        }
        if (state.filter(s -> s.getStatus() == SuspendedConversation.ConversationStatus.WAITING).isPresent()) {
            String other = state.get().getWorkflowExecutionId();
            throw new IllegalStateException("A conversa " + conversationId + " já espera outro formulário"
                    + (isBlank(other) ? "" : " (da execução " + other + ")"));
        }
        Map<String, Object> execution = executions.getExecution(tenant, executionId);
        String workflowId = execution != null && execution.get("workflowId") != null
                ? execution.get("workflowId").toString() : null;
        SuspendedConversation suspended = conversationService.suspend(conversationId, workflowId, executionId, form,
                formTimeout(timeout), Map.of(SpringConversationController.TENANT_METADATA, tenant));
        log.info("Conversa {} suspensa com o formulário {} da execução {}", conversationId, form.getId(),
                executionId);
        return suspended.getResumeToken();
    }

    /** O formulário que a conversa espera, no chat aberto — o mesmo evento do {@code POST /suspend}. */
    @Override
    public void announce(String tenantId, String conversationId) {
        conversationService.getById(conversationId)
                .filter(state -> state.getStatus() == SuspendedConversation.ConversationStatus.WAITING)
                .filter(state -> state.getForm() != null)
                .ifPresent(state -> announceForm(DefaultTenant.orDefault(tenantId), conversationId,
                        state.getResumeToken(), SpringConversationController.formEventOf(state.getForm(),
                                state.getWorkflowExecutionId())));
    }

    @Override
    public void withdraw(String conversationId, String reason) {
        retirarFormulario(conversationId, reason);
    }

    /**
     * Prazo da conversa à espera do formulário de um nó: o próprio do nó, quando ele tem um; senão o da fila de
     * aprovações. Sem prazo nenhum ({@code archflow.approval.timeout=PT0S} e o nó sem prazo), um longo — a conversa
     * não aceita "nunca expira".
     */
    private Duration formTimeout(Duration own) {
        if (own != null && !own.isZero() && !own.isNegative()) {
            return own;
        }
        Duration timeout = approvals.timeout();
        return timeout == null || timeout.isZero() || timeout.isNegative() ? Duration.ofDays(30) : timeout;
    }

    /** O status terminal do registro da execução, ou {@code null} se ela ainda pode esperar uma decisão. */
    private String terminalStatus(String tenantId, String executionId) {
        Map<String, Object> record = executions.getExecution(tenantId, executionId);
        Object status = record == null ? null : record.get("status");
        return status != null && TERMINAL.contains(status.toString()) ? status.toString() : null;
    }

    /**
     * O desfecho de uma execução, no chat: a saída dela como a fala do assistente, ou o que impediu que houvesse uma.
     * Vale para a execução continuada pelo formulário e para a iniciada por uma fala numa conversa ligada a um fluxo
     * ({@link ConversationFlowService}) — o mesmo formato e o mesmo canal da resposta do agente.
     *
     * @param continued {@code true} quando a execução foi continuada pelo envio de um formulário (muda só a frase)
     */
    public void deliverRun(String conversationId, String tenantId, String executionId,
                           FlowResult result, Throwable err, boolean continued) {
        try {
            if (err != null || result == null) {
                Throwable cause = err instanceof CompletionException && err.getCause() != null ? err.getCause() : err;
                replies.publishFailure(conversationId, tenantId, "A execução " + executionId
                        + (continued ? " falhou ao continuar: " : " falhou: ")
                        + (cause == null ? "sem resultado" : rootMessage(cause)));
                return;
            }
            ExecutionStatus status = result.getStatus();
            if (status == ExecutionStatus.COMPLETED) {
                String text = result.getOutput().map(FlowReplyText::of).orElse(null);
                replies.publishReply(conversationId, tenantId, isBlank(text)
                        ? ConversationMessage.system(conversationId,
                                "A execução " + executionId + " terminou sem saída para responder.")
                        : ConversationMessage.assistant(conversationId, text));
                return;
            }
            if (status == ExecutionStatus.PAUSED) {
                if (approvals.pausedAtForm(executionId)) {
                    // Parou num nó Formulário: o formulário novo já foi ao chat, e o aviso "aguarda outra decisão"
                    // mandaria a pessoa procurar a fila de Aprovações (RCHFLW-253). Lido do estado, e não da
                    // conversa: quem responde rápido já pode ter enviado o formulário novo quando este aviso sai.
                    // Só o fim da espera: sem ele o chat seguia "digitando" ao lado do formulário.
                    replies.publishEnd(conversationId, tenantId);
                    return;
                }
                replies.publishReply(conversationId, tenantId, ConversationMessage.system(conversationId,
                        "A execução " + executionId + (continued ? " parou de novo e aguarda outra decisão humana."
                                : " parou e aguarda uma decisão humana na fila de Aprovações.")));
                return;
            }
            replies.publishFailure(conversationId, tenantId, "A execução " + executionId + " terminou com "
                    + status + errorsOf(result.getErrors()));
        } catch (RuntimeException e) {
            log.error("Falha ao entregar na conversa {} o desfecho da execução {}", conversationId,
                    executionId, e);
        }
    }

    /**
     * A razão da falha, não o invólucro: o motor embrulha a exceção ({@code CompletionException} →
     * {@code FlowEngineException("Error executing flow: …")}) — a mesma regra do registro da execução. Em frase
     * legível, como os erros do resultado ({@link #errorsOf}).
     */
    private static String rootMessage(Throwable t) {
        Throwable cause = t;
        while (cause.getCause() != null && cause.getCause() != cause) {
            cause = cause.getCause();
        }
        return ErroDoProvedorLegivel.paraUsuario(messageOf(cause));
    }

    /**
     * Os erros do resultado, para o chat. O de um passo de LLM é o corpo HTTP do provedor, com o {@code user_id} da
     * conta OpenRouter da plataforma: o chat o mostrava cru, como o banner do trace (RCHFLW-298); sai na frase legível
     * do registro da execução ({@link ErroDoProvedorLegivel}).
     */
    private static String errorsOf(List<ExecutionError> errors) {
        if (errors == null || errors.isEmpty()) {
            return "";
        }
        return ": " + errors.stream().map(ExecutionError::message).filter(Objects::nonNull)
                .map(ErroDoProvedorLegivel::paraUsuario)
                .collect(Collectors.joining("; "));
    }

    private static String messageOf(Throwable t) {
        return t.getMessage() != null ? t.getMessage() : t.toString();
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }
}
