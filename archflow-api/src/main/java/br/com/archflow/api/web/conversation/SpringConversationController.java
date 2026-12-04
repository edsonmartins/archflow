package br.com.archflow.api.web.conversation;

import br.com.archflow.api.audit.AuditTrail;
import br.com.archflow.api.config.TenantContext;
import br.com.archflow.api.config.WorkflowPermissionInterceptor;
import br.com.archflow.api.conversation.ConversationController;
import br.com.archflow.api.conversation.ConversationResumeService;
import br.com.archflow.api.conversation.dto.ConversationResponse;
import br.com.archflow.api.conversation.dto.ResumeRequest;
import br.com.archflow.api.conversation.dto.SuspendRequest;
import br.com.archflow.api.web.approval.SpringApprovalController;
import br.com.archflow.conversation.domain.Conversation;
import br.com.archflow.conversation.form.FormData;
import br.com.archflow.conversation.form.FormRegistry;
import br.com.archflow.conversation.message.ConversationMessage;
import br.com.archflow.conversation.service.ConversationService;
import br.com.archflow.conversation.state.SuspendedConversation;
import br.com.archflow.model.security.ApiKeyScope;
import br.com.archflow.model.tenant.DefaultTenant;
import br.com.archflow.observability.audit.AuditAction;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.time.Instant;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;

/**
 * Conversas da UI.
 *
 * <p><b>Tenant (RCHFLW-71).</b> Cada conversa tem um dono, e lista, detalhe, mensagens, envio,
 * suspensão, retomada e cancelamento só alcançam as do tenant da requisição ({@link TenantContext});
 * a de outro tenant responde 404, como se não existisse. Antes o store de mensagens era um mapa
 * global e a lista devolvia as conversas de todos os tenants do processo.
 *
 * <p>O dono fica gravado onde a conversa já vive, sem um registro paralelo que pudesse divergir
 * dela: nos metadados ({@link #TENANT_METADATA}) da mensagem que a abre — a de sistema do
 * {@code POST} ou do {@code POST /suspend} que a cria, ou a primeira mensagem do usuário quando ela
 * nasce por um envio — e, numa conversa suspensa, também no contexto do estado (que o store JDBC
 * persiste). Conversa sem nenhum dos dois é anterior a esta regra e pertence ao tenant padrão
 * ({@link DefaultTenant#ID}).
 *
 * <p>Toda conversa criada por este controller precisa da mensagem marcada, e não só do contexto: o
 * estado suspenso some no cancelamento, na expiração e na limpeza, e as mensagens que o serviço
 * acrescenta sozinho ("Conversation cancelled", "Form submitted: ...") não levam tenant — sem a
 * marca, a conversa cairia no tenant padrão, com o formulário preenchido dentro.
 */
@RestController
@RequestMapping("/api/conversations")
public class SpringConversationController {

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(SpringConversationController.class);

    /** Chave do tenant dono nos metadados da mensagem que abre a conversa e no contexto da suspensa. */
    public static final String TENANT_METADATA = "tenantId";

    /**
     * Quem abriu a conversa (o usuário autenticado), nos metadados da mensagem de abertura. As conversas do chat
     * não têm {@code userId} no contexto, e a lista mostrava "—" como usuário (QA8, RCHFLW-253).
     */
    public static final String OPENED_BY_METADATA = "openedBy";

    /** Tamanho do título derivado da primeira fala, quando a conversa não tem título próprio. */
    static final int DERIVED_TITLE_MAX_LENGTH = 80;

    /**
     * Tamanho máximo do id escolhido pelo cliente: o das colunas {@code conversations.id},
     * {@code conversation_messages.conversation_id} e {@code suspended_conversations.conversation_id}
     * (VARCHAR(64), migrations V2_1/V2_2). Conferido aqui, em memória também: com JDBC um id maior falhava
     * no banco, na primeira mensagem, como 500; em dev era aceito — o mesmo pedido não pode valer num
     * ambiente e quebrar no outro.
     */
    static final int MAX_CONVERSATION_ID_LENGTH = 64;

    private final ConversationController delegate;
    private final ConversationService conversationService;
    private final br.com.archflow.api.conversation.ConversationReplyService replyService;
    private final ConversationResumeService resumeService;
    private final FormRegistry forms;

    /**
     * A mesma propriedade que liga o filtro JWT e os interceptors de papel: desligada (dev), o envio de
     * formulário não confere permissão nenhuma, como antes.
     */
    @Value("${archflow.security.auth.enabled:false}")
    private boolean authEnabled;

    public SpringConversationController(ConversationController delegate,
                                        ConversationService conversationService,
                                        br.com.archflow.api.conversation.ConversationReplyService replyService,
                                        ConversationResumeService resumeService,
                                        FormRegistry forms) {
        this.delegate = delegate;
        this.conversationService = conversationService;
        this.replyService = replyService;
        this.resumeService = resumeService;
        this.forms = forms;
    }

    private AuditTrail auditTrail = AuditTrail.noop();

    /**
     * Conversa ligada a um fluxo: a fala do usuário executa o fluxo em vez de pedir a resposta ao agente. Opcional
     * — sem ela (testes, instalações que montam o controller à mão), toda conversa responde pelo agente, como antes.
     */
    private br.com.archflow.api.conversation.ConversationFlowService flows;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setConversationFlows(br.com.archflow.api.conversation.ConversationFlowService flows) {
        this.flows = flows;
    }

    /** Trilha de auditoria (RCHFLW-237); opcional, no-op sem ela. */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setAuditTrail(AuditTrail auditTrail) {
        if (auditTrail != null) {
            this.auditTrail = auditTrail;
        }
    }

    /** Cria uma conversa sem fluxo — a que responde pelo agente. */
    public ResponseEntity<Map<String, String>> create() {
        return create(null);
    }

    /**
     * Cria uma conversa vazia (registrada por uma mensagem de sistema) e
     * devolve o id — dá à UI um caminho para iniciar conversas.
     *
     * <p>Com {@code workflowId}, a conversa nasce ligada a esse fluxo do tenant: cada fala do usuário o executa e a
     * saída dele é a resposta (ver {@link #sendMessage}). O fluxo é conferido antes de criar qualquer coisa — o de
     * outro tenant, ou inexistente, é 400 e não deixa conversa nenhuma.</p>
     */
    @PostMapping
    public ResponseEntity<Map<String, String>> create(@RequestBody(required = false) CreateConversationRequest request) {
        String workflowId = request == null || request.workflowId() == null || request.workflowId().isBlank()
                ? null : request.workflowId().strip();
        String tenantId = TenantContext.currentTenantId();
        if (workflowId != null) {
            if (flows == null) {
                throw new IllegalArgumentException("Esta instalação não liga conversas a fluxos");
            }
            flows.requireWorkflow(tenantId, workflowId);
        }
        String id = java.util.UUID.randomUUID().toString();
        conversationService.addMessage(openingMessage(id, ConversationMessage.Role.SYSTEM, workflowId == null
                ? "Conversa iniciada" : "Conversa iniciada, ligada ao fluxo " + workflowId));
        if (workflowId != null) {
            flows.link(id, workflowId);
        }
        auditTrail.record(AuditAction.CREATE, "conversation", id, true, null,
                workflowId == null ? null : Map.of("workflowId", workflowId));
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("id", id));
    }

    @GetMapping
    public PagedConversationResponse listConversations(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String search,
            @RequestParam(required = false) String since,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20", name = "pageSize") int pageSize) {
        Instant sinceInstant = parseInstant(since);
        String tenantId = TenantContext.currentTenantId();

        List<ConversationDto> filtered = conversationService.listConversationIds(tenantId).stream()
                .map(this::toConversation)
                .flatMap(Optional::stream)
                .filter(conversation -> tenantId.equals(conversation.tenantId()))
                .filter(conversation -> matchesStatus(conversation, status))
                .filter(conversation -> matchesSince(conversation, sinceInstant))
                .filter(conversation -> matchesSearch(conversation, search))
                .sorted(Comparator.comparing(ConversationDto::updatedAt).reversed())
                .toList();

        int safePage = Math.max(page, 0);
        int safePageSize = Math.max(pageSize, 1);
        int fromIndex = Math.min(safePage * safePageSize, filtered.size());
        int toIndex = Math.min(fromIndex + safePageSize, filtered.size());

        return new PagedConversationResponse(
                filtered.subList(fromIndex, toIndex),
                safePage,
                safePageSize,
                filtered.size()
        );
    }

    /**
     * Suspender uma conversa existente de outro tenant é 404. Uma conversa nova nasce suspensa com o
     * tenant de quem pediu no contexto (ver {@code ConversationControllerImpl.suspend}) e numa mensagem
     * de abertura marcada, gravada antes de delegar: o contexto não basta, porque some com o estado no
     * cancelamento ou na expiração (ver o javadoc da classe), e gravar antes garante o dono mesmo que
     * a suspensão falhe depois de salvar o estado.
     *
     * <p>O formulário ({@code formId}) e a execução que o envio dele vai continuar são conferidos
     * antes de tudo (RCHFLW-67): um pedido inválido é 400/409 e não cria conversa nenhuma. Suspensa, a
     * conversa publica o formulário no stream do chat — o {@code ConversationManager} publicava para
     * uma lista de assinantes vazia.</p>
     */
    @PostMapping("/suspend")
    public ConversationResponse suspend(@RequestBody SuspendRequest request) {
        String tenantId = TenantContext.currentTenantId();
        if (request != null) {
            forms.require(request.formId());
        }
        if (request != null && request.conversationId() != null) {
            String id = request.conversationId();
            boolean existed = exists(id);
            if (existed && !belongsToCaller(id)) {
                throw notFound(id);
            }
            requireNotCancelled(id);
            resumeService.validateTarget(tenantId, request.workflowId(), request.executionId());
            if (!existed) {
                conversationService.addMessage(
                        openingMessage(id, ConversationMessage.Role.SYSTEM, "Conversa iniciada"));
            }
        }
        ConversationResponse response = delegate.suspend(request);
        conversationService.getById(response.conversationId())
                .filter(state -> state.getForm() != null)
                .ifPresent(state -> resumeService.announceForm(tenantId, response.conversationId(),
                        response.resumeToken(), formEvent(toFormData(state.getForm()),
                                state.getWorkflowExecutionId())));
        return response;
    }

    /**
     * O token de retomada não basta: a conversa também precisa ser do tenant de quem retoma. A
     * resposta para o token de outro tenant é a mesma do token inválido.
     *
     * <p>O envio continua a execução associada com os dados do formulário — ou, sem execução, pede a
     * resposta do agente — e a resposta chega pelo stream do chat (RCHFLW-67). Quem enviou é o do
     * token, como o decisor da fila de aprovações, e fica gravado como quem decidiu o portão.</p>
     */
    @PostMapping("/resume")
    public ConversationResponse resume(@RequestBody ResumeRequest request) {
        if (request == null || request.resumeToken() == null) {
            throw new IllegalArgumentException("resumeToken é obrigatório");
        }
        Optional<SuspendedConversation> state = conversationService.getByToken(request.resumeToken());
        if (state.isPresent() && !belongsToCaller(state.get().getConversationId())) {
            throw ConversationController.NotFoundException.formNotAvailable();
        }
        if (authEnabled && state.isPresent() && state.get().getWorkflowExecutionId() != null
                && !state.get().getWorkflowExecutionId().isBlank()) {
            // Ligado a uma execução, o envio aprova o portão dela pelo mesmo caminho da fila de aprovações
            // (ConversationResumeService.resume → submitInput), e quem enviou fica gravado como o decisor.
            // Exige a permissão de decidir lá (execution:manage); sem isto o formulário do chat contornava
            // a regra do POST /api/approvals/{id} (QA2 P1). Só o controller sabe se há execução: o
            // interceptor vê o caminho, não a conversa.
            Optional<Map<String, Object>> refusal = WorkflowPermissionInterceptor.refusal(currentRequest(),
                    ApiKeyScope.EXECUTION_MANAGE.getPermission());
            if (refusal.isPresent()) {
                throw new PermissionDeniedException(refusal.get());
            }
        }
        return resumeService.resume(request, TenantContext.currentTenantId(),
                SpringApprovalController.authenticatedDecider(currentRequest()));
    }

    private static jakarta.servlet.http.HttpServletRequest currentRequest() {
        return RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes sra
                ? sra.getRequest() : null;
    }

    /** O {@code 403} do envio de formulário sem a permissão, com o corpo do interceptor de papéis. */
    static final class PermissionDeniedException extends RuntimeException {
        private final transient Map<String, Object> body;

        PermissionDeniedException(Map<String, Object> body) {
            super(String.valueOf(body.get("message")));
            this.body = body;
        }
    }

    @ExceptionHandler(PermissionDeniedException.class)
    public ResponseEntity<Map<String, Object>> handleForbidden(PermissionDeniedException ex) {
        return ResponseEntity.status(HttpStatus.FORBIDDEN).body(ex.body);
    }

    /**
     * As chaves do evento {@code interaction/form} do protocolo, com os campos do {@code formData} — e a
     * execução que o envio continua, quando há uma: com ela o chat sabe que enviar exige
     * {@code execution:manage} (ver {@link #resume}) e desabilita o formulário de quem não a tem, em vez
     * de oferecer um envio que o servidor recusa (QA2 RCHFLW-136).
     */
    private static Map<String, Object> formEvent(FormDataDto form, String executionId) {
        return formEventOf(form, executionId);
    }

    /**
     * O evento {@code interaction/form} de {@code form} — o mesmo que o {@code POST /suspend} publica. Público para o
     * nó Formulário de um fluxo publicar o seu igual (RCHFLW-253): o chat monta o formulário pelos dois caminhos.
     */
    public static Map<String, Object> formEventOf(FormData form, String executionId) {
        return formEventOf(toFormData(form), executionId);
    }

    private static Map<String, Object> formEventOf(FormDataDto form, String executionId) {
        Map<String, Object> event = new LinkedHashMap<>();
        if (executionId != null && !executionId.isBlank()) {
            event.put("executionId", executionId);
        }
        event.put("formId", form.id());
        event.put("title", form.title());
        event.put("description", form.description());
        event.put("fields", form.fields());
        event.put("submitLabel", form.submitLabel());
        event.put("cancelLabel", form.cancelLabel());
        return event;
    }

    @GetMapping("/{id}")
    public ConversationDto getConversation(@PathVariable String id) {
        String tenantId = TenantContext.currentTenantId();
        return toConversation(id)
                .filter(conversation -> tenantId.equals(conversation.tenantId()))
                .orElseThrow(() -> notFound(id));
    }

    @GetMapping("/{id}/messages")
    public List<MessageDto> getMessages(@PathVariable String id) {
        requireOwned(id);
        return conversationService.getMessages(id).stream().map(this::toMessage).toList();
    }

    /**
     * Enviar para a conversa de outro tenant é 404. Enviar para um id ainda sem conversa a cria — como
     * antes —, e então a primeira mensagem leva o tenant de quem enviou, que passa a ser o dono. Uma
     * conversa cancelada não recebe novos turnos (409): antes ela aceitava a mensagem e o agente
     * respondia (RCHFLW-194).
     *
     * <p>A mensagem aceita vai ao stream da conversa ({@code chat/message}, papel {@code user}, com o
     * id gravado): um segundo visualizador da mesma conversa só recebia as respostas do assistente.</p>
     */
    @PostMapping("/{id}/messages")
    public SendMessageResponse sendMessage(@PathVariable String id,
                                           @RequestBody SendMessageRequest request) {
        requireCanSend(id);
        String tenantId = TenantContext.currentTenantId();
        ConversationMessage message;
        String workflowId = null;
        if (exists(id)) {
            if (!belongsToCaller(id)) {
                throw notFound(id);
            }
            requireNotCancelled(id);
            workflowId = flows == null ? null : flows.linkedWorkflow(id).orElse(null);
            if (workflowId != null) {
                requireNotAwaitingForm(id);
            }
            message = ConversationMessage.user(id, request.content());
        } else {
            message = openingMessage(id, ConversationMessage.Role.USER, request.content());
        }
        conversationService.addMessage(message);
        replyService.publishUserMessage(id, tenantId, message);
        if (workflowId != null) {
            // Conversa ligada a um fluxo: a fala executa o fluxo, no tenant da conversa, e a saída dele volta ao
            // chat pelo mesmo stream (assíncrona, como o /execute).
            flows.runAsync(id, tenantId, workflowId, request.content());
        } else {
            // Dispara a resposta do agente (assíncrona) — entregue via SSE em
            // GET /api/stream/{tenant}/{conversationId}, no canal do tenant dono.
            replyService.replyAsync(id, tenantId);
        }
        return new SendMessageResponse(message.id());
    }

    /**
     * Falar na conversa exige {@code workflow:execute}: cada fala aciona o agente ou, numa conversa ligada a um fluxo,
     * executa o fluxo — o que o {@code POST /api/workflows/{id}/execute} exige. Conferido aqui, antes de qualquer
     * gravação, e não no interceptor de {@code /api/conversations/**} (que deixa esta rota para cá,
     * {@link WorkflowPermissionInterceptor#refusedByController}): numa conversa ligada a recusa diz por quê, e o
     * interceptor, que só vê o caminho, respondia antes com a frase genérica em inglês — a daqui nunca era alcançada
     * (RCHFLW-304). Conversa de outro tenant, ou que não existe, recebe a genérica: a recusa não revela o vínculo dela.
     */
    private void requireCanSend(String conversationId) {
        if (!authEnabled) {
            return;
        }
        Optional<Map<String, Object>> refusal = WorkflowPermissionInterceptor.refusal(currentRequest(),
                ApiKeyScope.WORKFLOW_EXECUTE.getPermission());
        if (refusal.isEmpty()) {
            return;
        }
        // A mesma linha que o interceptor registrava ao recusar: a recusa desta rota saiu de lá, o rastro não.
        log.warn("Denying POST /api/conversations/{}/messages — {}", conversationId, refusal.get().get("message"));
        Map<String, Object> body = new LinkedHashMap<>(refusal.get());
        String workflowId = flows != null && exists(conversationId) && belongsToCaller(conversationId)
                ? flows.linkedWorkflow(conversationId).orElse(null) : null;
        if (workflowId != null) {
            body.put("message", "Esta conversa está ligada ao fluxo " + workflowId + ": cada mensagem executa o "
                    + "fluxo, o que exige a permissão " + ApiKeyScope.WORKFLOW_EXECUTE.getPermission()
                    + ", que você não tem. Peça a um administrador.");
        }
        throw new PermissionDeniedException(body);
    }

    /**
     * Enquanto a conversa ligada a um fluxo espera o formulário de uma execução, a fala livre é recusada (409): uma
     * nova execução tentaria pedir outro formulário na mesma conversa e falharia. Nada é gravado.
     */
    private void requireNotAwaitingForm(String conversationId) {
        if (conversationService.getById(conversationId)
                .filter(s -> s.getStatus() == SuspendedConversation.ConversationStatus.WAITING).isPresent()) {
            throw new IllegalStateException("A conversa " + conversationId + " espera o envio do formulário; "
                    + "preencha-o para o fluxo continuar.");
        }
    }

    /**
     * Cancela a conversa, suspensa ou ativa, e responde 204 — sem corpo, como o cliente HTTP da UI
     * espera. Era um 200 de corpo vazio, que o cliente tentava ler como JSON: o cancelamento acontecia,
     * mas o chat mostrava erro e o badge seguia SUSPENSA (RCHFLW-194). O formulário sai também dos
     * outros visualizadores ({@code interaction/cancel}), e o aviso de sistema que o cancelamento grava vai
     * ao stream deles — antes ficava só no histórico, e quem acompanhava não via que a conversa acabou.
     */
    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void cancel(@PathVariable String id) {
        requireOwned(id);
        String tenantId = TenantContext.currentTenantId();
        int before = conversationService.getMessages(id).size();
        // Pelo serviço de retomada, e não direto no delegate: uma conversa que espera o formulário de um nó do fluxo
        // leva junto a execução parada nele, sob o mesmo lock do envio.
        resumeService.cancel(tenantId, id);
        // O que o cancelamento gravou (o aviso; nada num segundo cancelamento) — o serviço não devolve a
        // fala, então ela é lida da transcrição.
        List<ConversationMessage> after = conversationService.getMessages(id);
        after.subList(Math.min(before, after.size()), after.size()).stream()
                .filter(m -> m.role() == ConversationMessage.Role.SYSTEM)
                .forEach(m -> replyService.publishStoredNotice(id, tenantId, m));
        resumeService.announceFormWithdrawn(tenantId, id);
    }

    /** Cancelada, a conversa não recebe mensagem, suspensão nem formulário novo. */
    private void requireNotCancelled(String conversationId) {
        if (conversationService.getRecord(conversationId)
                .filter(r -> r.status() == Conversation.ConversationStatus.CANCELLED).isPresent()) {
            throw new IllegalStateException("A conversa " + conversationId
                    + " foi cancelada e não recebe novas mensagens");
        }
    }

    @ExceptionHandler(ConversationController.NotFoundException.class)
    public ResponseEntity<Map<String, String>> handleNotFound(ConversationController.NotFoundException ex) {
        return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", ex.getMessage()));
    }

    private boolean exists(String conversationId) {
        return conversationService.getRecord(conversationId).isPresent()
                || conversationService.getById(conversationId).isPresent();
    }

    private boolean belongsToCaller(String conversationId) {
        return TenantContext.currentTenantId().equals(ownerOf(conversationService.getRecord(conversationId),
                conversationService.getById(conversationId), conversationService.getMessages(conversationId)));
    }

    /** Inexistente e de outro tenant dão o mesmo 404: a resposta não revela que o id existe. */
    private void requireOwned(String conversationId) {
        if (!exists(conversationId) || !belongsToCaller(conversationId)) {
            throw notFound(conversationId);
        }
    }

    /**
     * Mensagem que abre a conversa, marcada com o tenant da requisição — é ela que registra o dono. Toda
     * conversa nova passa por aqui, então é aqui que o id do cliente é conferido (400, antes de qualquer
     * gravação).
     */
    private static ConversationMessage openingMessage(String conversationId, ConversationMessage.Role role,
                                                      String content) {
        if (conversationId.length() > MAX_CONVERSATION_ID_LENGTH) {
            throw new IllegalArgumentException("O id da conversa tem " + conversationId.length()
                    + " caracteres; o máximo é " + MAX_CONVERSATION_ID_LENGTH);
        }
        Map<String, Object> metadata = new LinkedHashMap<>();
        metadata.put(TENANT_METADATA, TenantContext.currentTenantId());
        String openedBy = authenticatedUser();
        if (openedBy != null) {
            metadata.put(OPENED_BY_METADATA, openedBy);
        }
        return new ConversationMessage(java.util.UUID.randomUUID().toString(), conversationId, role,
                content, Instant.now(), Map.copyOf(metadata));
    }

    /** O usuário autenticado da requisição; {@code null} sem requisição ou sem autenticação. */
    private static String authenticatedUser() {
        jakarta.servlet.http.HttpServletRequest request = currentRequest();
        if (request == null) {
            return null;
        }
        // Os mesmos atributos que o decisor de uma aprovação usa (SpringApprovalController.authenticatedDecider).
        for (String attribute : List.of(br.com.archflow.api.config.JwtAuthenticationFilter.ATTR_USERNAME,
                br.com.archflow.api.config.JwtAuthenticationFilter.ATTR_USER_ID)) {
            if (request.getAttribute(attribute) instanceof String s && !s.isBlank()) {
                return s;
            }
        }
        return null;
    }

    /** Quem abriu a conversa: o primeiro {@link #OPENED_BY_METADATA} gravado nas mensagens. */
    static String openedBy(List<ConversationMessage> messages) {
        for (ConversationMessage message : messages) {
            if (message.metadata() != null && message.metadata().get(OPENED_BY_METADATA) instanceof String s
                    && !s.isBlank()) {
                return s;
            }
        }
        return null;
    }

    /**
     * Título de uma conversa sem título próprio: a primeira fala do usuário, numa linha e cortada. A lista
     * mostrava o UUID no lugar do título (QA8, RCHFLW-253).
     */
    static String derivedTitle(List<ConversationMessage> messages) {
        for (ConversationMessage message : messages) {
            if (message.role() != ConversationMessage.Role.USER || message.content() == null) {
                continue;
            }
            String text = message.content().replaceAll("\\s+", " ").strip();
            if (text.isEmpty()) {
                continue;
            }
            return text.length() > DERIVED_TITLE_MAX_LENGTH
                    ? text.substring(0, DERIVED_TITLE_MAX_LENGTH - 1).stripTrailing() + "…"
                    : text;
        }
        return null;
    }

    private static ConversationController.NotFoundException notFound(String conversationId) {
        return new ConversationController.NotFoundException("Conversa não encontrada: " + conversationId);
    }

    /**
     * Dono da conversa: o tenant do registro durável, gravado com a primeira mensagem (RCHFLW-181); sem
     * registro, a regra de antes ({@link #ownerOf(Optional, List)}).
     */
    public static String ownerOf(Optional<Conversation> record, Optional<SuspendedConversation> state,
                                 List<ConversationMessage> messages) {
        return record.map(Conversation::tenantId).orElseGet(() -> ownerOf(state, messages));
    }

    /**
     * Dono da conversa: o tenant gravado na primeira mensagem que o traz (a que abriu a conversa);
     * senão o do contexto da conversa suspensa; senão o tenant padrão — conversa anterior ao tenant.
     */
    static String ownerOf(Optional<SuspendedConversation> state, List<ConversationMessage> messages) {
        for (ConversationMessage message : messages) {
            Object tenant = message.metadata() == null ? null : message.metadata().get(TENANT_METADATA);
            if (tenant instanceof String s && !s.isBlank()) {
                return s;
            }
        }
        return DefaultTenant.orDefault(state.map(SuspendedConversation::getContext)
                .map(SpringConversationController::tenantOfContext)
                .orElse(null));
    }

    /**
     * Tenant gravado no contexto do estado. A retomada ({@link SuspendedConversation#resume}) não o
     * mantém no topo: move o contexto inteiro para {@code originalContext}. Sem descer até ele, uma
     * conversa retomada cujas mensagens não estão mais no store em memória (reinício do processo, com
     * o estado no JDBC) cairia no tenant padrão.
     */
    private static String tenantOfContext(Map<String, Object> context) {
        Map<?, ?> current = context;
        // Limite de profundidade só por defesa: cada retomada aninha um nível, e uma conversa só é
        // retomada uma vez (o RESUMED não é mais WAITING).
        for (int depth = 0; current != null && depth < 8; depth++) {
            if (current.get(TENANT_METADATA) instanceof String s && !s.isBlank()) {
                return s;
            }
            current = current.get("originalContext") instanceof Map<?, ?> original ? original : null;
        }
        return null;
    }

    private Optional<ConversationDto> toConversation(String conversationId) {
        Optional<Conversation> record = conversationService.getRecord(conversationId);
        Optional<SuspendedConversation> state = conversationService.getById(conversationId);
        List<ConversationMessage> messages = conversationService.getMessages(conversationId);

        if (record.isEmpty() && state.isEmpty() && messages.isEmpty()) {
            return Optional.empty();
        }

        // A criação é a da conversa (registro, primeira mensagem), não a da suspensão: o "Criada em"
        // passava a ser a hora em que ela foi suspensa (RCHFLW-194).
        Instant createdAt = record.map(Conversation::createdAt)
                .or(() -> messages.isEmpty() ? Optional.empty() : Optional.of(messages.get(0).timestamp()))
                .or(() -> state.map(SuspendedConversation::getCreatedAt))
                .orElseGet(Instant::now);
        Instant updatedAt = messages.isEmpty()
                ? createdAt
                : messages.get(messages.size() - 1).timestamp();

        Map<String, Object> context = state.map(SuspendedConversation::getContext).orElse(Map.of());
        String lastMessage = messages.isEmpty() ? null : messages.get(messages.size() - 1).content();
        String linkedWorkflowId = record.map(Conversation::workflowId).orElse(null);
        String owner = ownerOf(record, state, messages);
        // O nome só para mostrar o vínculo; nulo com o fluxo apagado — a tela diz isso, em vez de um link para 404.
        String linkedWorkflowName = linkedWorkflowId == null || flows == null
                ? null : flows.workflowName(owner, linkedWorkflowId);
        // Token, formulário e execução só da espera em curso: o estado retomado (RESUMED) continua no store, e a
        // conversa já ACTIVE devolvia o formulário consumido, com um token que só serve para um 409 — no "Bruto" da
        // tela também (RCHFLW-302).
        Optional<SuspendedConversation> waiting = state
                .filter(s -> s.getStatus() == SuspendedConversation.ConversationStatus.WAITING);

        return Optional.of(new ConversationDto(
                conversationId,
                state.map(SuspendedConversation::getWorkflowId)
                        .orElse(firstNonBlank(stringValue(context.get("workflowId")), linkedWorkflowId)),
                owner,
                firstNonBlank(stringValue(context.get("userId")), openedBy(messages)),
                stringValue(context.getOrDefault("channel", "API")),
                statusOf(record, state),
                stringValue(context.get("persona")),
                firstNonBlank(stringValue(context.get("title")), derivedTitle(messages)),
                waiting.map(SuspendedConversation::getResumeToken).orElse(null),
                waiting.map(SuspendedConversation::getForm).map(SpringConversationController::toFormData).orElse(null),
                createdAt,
                updatedAt,
                messages.size(),
                lastMessage,
                waiting.map(SuspendedConversation::getWorkflowExecutionId).filter(id -> !id.isBlank()).orElse(null),
                linkedWorkflowId,
                linkedWorkflowName
        ));
    }

    private boolean matchesStatus(ConversationDto conversation, String status) {
        return status == null || status.isBlank() || "ALL".equalsIgnoreCase(status) || conversation.status().equalsIgnoreCase(status);
    }

    private boolean matchesSince(ConversationDto conversation, Instant since) {
        return since == null || !conversation.updatedAt().isBefore(since);
    }

    private boolean matchesSearch(ConversationDto conversation, String search) {
        if (search == null || search.isBlank()) return true;
        String normalized = search.toLowerCase(Locale.ROOT);
        return contains(conversation.id(), normalized)
                || contains(conversation.workflowId(), normalized)
                || contains(conversation.tenantId(), normalized)
                || contains(conversation.userId(), normalized)
                || contains(conversation.channel(), normalized)
                || contains(conversation.persona(), normalized)
                || contains(conversation.title(), normalized)
                || contains(conversation.lastMessage(), normalized);
    }

    private boolean contains(String value, String search) {
        return value != null && value.toLowerCase(Locale.ROOT).contains(search);
    }

    private Instant parseInstant(String raw) {
        if (raw == null || raw.isBlank()) return null;
        try {
            return Instant.parse(raw);
        } catch (Exception ignored) {
            return null;
        }
    }

    /**
     * O cancelamento do registro vence: o estado de suspensão some ao cancelar, e sem o registro a
     * conversa voltava a ser ACTIVE (RCHFLW-194). Fora isso, o da suspensão, como antes; sem suspensão,
     * o do registro.
     */
    private String statusOf(Optional<Conversation> record, Optional<SuspendedConversation> state) {
        if (record.filter(r -> r.status() == Conversation.ConversationStatus.CANCELLED).isPresent()) {
            return Conversation.ConversationStatus.CANCELLED.name();
        }
        return state.map(s -> mapStatus(s.getStatus()))
                .orElseGet(() -> record.map(r -> r.status().name()).orElse("ACTIVE"));
    }

    private String mapStatus(SuspendedConversation.ConversationStatus status) {
        return switch (status) {
            case WAITING -> "SUSPENDED";
            case RESUMED -> "ACTIVE";
            case CANCELLED -> "CANCELLED";
            case TIMED_OUT -> "CLOSED";
            case COMPLETED -> "COMPLETED";
        };
    }

    private static FormDataDto toFormData(FormData formData) {
        return new FormDataDto(
                formData.getId(),
                formData.getTitle(),
                formData.getDescription(),
                formData.getFields().stream().map(SpringConversationController::toFormField).toList(),
                formData.getSubmitLabel(),
                formData.getCancelLabel()
        );
    }

    private static FormFieldDto toFormField(FormData.FormField field) {
        return new FormFieldDto(
                field.getName(),
                field.getLabel(),
                field.getType().toUpperCase(Locale.ROOT).replace('-', '_'),
                field.isRequired(),
                field.getPlaceholder(),
                field.getDefaultValue() != null ? String.valueOf(field.getDefaultValue()) : null,
                field.getOptions() == null ? null : field.getOptions().stream()
                        .map(option -> new FormOptionDto(option.value(), option.label()))
                        .toList(),
                field.getDescription()
        );
    }

    private MessageDto toMessage(ConversationMessage message) {
        return new MessageDto(
                message.id(),
                message.role().name().toLowerCase(Locale.ROOT),
                message.content(),
                message.timestamp(),
                message.metadata()
        );
    }

    private String stringValue(Object value) {
        return value == null ? null : String.valueOf(value);
    }

    private static String firstNonBlank(String first, String second) {
        return first != null && !first.isBlank() ? first : second;
    }

    public record PagedConversationResponse(
            List<ConversationDto> items,
            int page,
            int pageSize,
            int total
    ) {}

    public record ConversationDto(
            String id,
            String workflowId,
            String tenantId,
            String userId,
            String channel,
            String status,
            String persona,
            String title,
            String resumeToken,
            FormDataDto formData,
            Instant createdAt,
            Instant updatedAt,
            int messageCount,
            String lastMessage,
            /**
             * A execução que o formulário pendente continua, ou {@code null}. Com ela, enviar o formulário
             * exige {@code execution:manage}, como decidir na fila de aprovações (ver {@link #resume}).
             */
            String executionId,
            /**
             * O fluxo a que a conversa está ligada — cada fala do usuário o executa —, ou {@code null} na conversa
             * que responde pelo agente.
             */
            String linkedWorkflowId,
            /** O nome do fluxo ligado; {@code null} quando ele não existe mais no tenant (apagado). */
            String linkedWorkflowName
    ) {}

    /** Corpo opcional do {@code POST /api/conversations}: o fluxo a que a conversa nasce ligada. */
    public record CreateConversationRequest(String workflowId) {}

    public record FormDataDto(
            String id,
            String title,
            String description,
            List<FormFieldDto> fields,
            String submitLabel,
            String cancelLabel
    ) {}

    public record FormFieldDto(
            String id,
            String label,
            String type,
            boolean required,
            String placeholder,
            String defaultValue,
            List<FormOptionDto> options,
            String description
    ) {}

    public record FormOptionDto(String value, String label) {}

    public record MessageDto(
            String id,
            String role,
            String content,
            Instant timestamp,
            Map<String, Object> metadata
    ) {}

    public record SendMessageRequest(String content) {}

    public record SendMessageResponse(String messageId) {}
}
