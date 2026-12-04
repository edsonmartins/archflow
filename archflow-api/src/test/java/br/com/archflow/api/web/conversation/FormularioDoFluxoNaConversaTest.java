package br.com.archflow.api.web.conversation;

import br.com.archflow.agent.persistence.InMemoryFlowRepository;
import br.com.archflow.agent.streaming.ArchflowDomain;
import br.com.archflow.agent.streaming.ArchflowEvent;
import br.com.archflow.agent.streaming.ArchflowEventType;
import br.com.archflow.agent.streaming.EventStreamRegistry;
import br.com.archflow.api.agent.mcp.McpAgentHost;
import br.com.archflow.api.approval.dto.ApprovalSubmitRequest;
import br.com.archflow.api.approval.impl.ApprovalQueueService;
import br.com.archflow.api.audit.AuditTrail;
import br.com.archflow.api.config.JwtAuthenticationFilter;
import br.com.archflow.api.conversation.ConversationReplyService;
import br.com.archflow.api.conversation.ConversationResumeService;
import br.com.archflow.api.conversation.dto.ResumeRequest;
import br.com.archflow.api.conversation.impl.ConversationControllerImpl;
import br.com.archflow.api.flow.DefaultFlowStepFactory;
import br.com.archflow.api.flow.DefaultWorkflowDeserializer;
import br.com.archflow.api.flow.FlowEngineFactory;
import br.com.archflow.api.flow.InMemoryStateManager;
import br.com.archflow.api.flow.StepRecordingListener;
import br.com.archflow.engine.lifecycle.FlowLifecycleListeners;
import br.com.archflow.api.orchestration.DynamicWorkflowService;
import br.com.archflow.api.web.workflow.InMemoryWorkflowRuntimeStore;
import br.com.archflow.api.web.workflow.SpringWorkflowCrudController;
import br.com.archflow.conversation.ConversationManager;
import br.com.archflow.conversation.form.FormRegistry;
import br.com.archflow.conversation.form.InMemoryFormRegistry;
import br.com.archflow.conversation.message.ConversationMessage;
import br.com.archflow.conversation.service.ConversationService;
import br.com.archflow.conversation.service.DefaultConversationService;
import br.com.archflow.conversation.state.InMemorySuspendedConversationStore;
import br.com.archflow.conversation.state.SuspendedConversation;
import br.com.archflow.engine.api.FlowEngine;
import br.com.archflow.engine.core.StateManager;
import br.com.archflow.langchain4j.provider.LLMConfigResolver;
import br.com.archflow.model.config.ResolvedLLMConfig;
import br.com.archflow.model.engine.ExecutionKeys;
import br.com.archflow.model.flow.FlowStatus;
import br.com.archflow.model.tenant.DefaultTenant;
import br.com.archflow.observability.audit.InMemoryAuditRepository;
import br.com.archflow.plugin.api.catalog.ComponentCatalog;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * RCHFLW-253: o fluxo pede um formulário dentro da conversa — o nó {@code form}.
 *
 * <p>Antes, só o {@code POST /api/conversations/suspend} feito à mão punha uma conversa à espera de um formulário;
 * nenhum fluxo pedia. Aqui tudo é de verdade — o documento do designer passa pelo desserializador e pela fábrica do
 * servidor, a execução começa pelo {@code POST /api/workflows/{id}/execute} com o {@code conversationId} na entrada,
 * e o envio é o {@code POST /api/conversations/resume} que o chat já usa.</p>
 */
@DisplayName("Nó Formulário: o fluxo pede um formulário na conversa (RCHFLW-253)")
class FormularioDoFluxoNaConversaTest {

    /** Registry que guarda, em ordem, cada evento publicado e o canal em que saiu. */
    private static final class RegistryQueAnota extends EventStreamRegistry {
        final BlockingQueue<Map.Entry<String, ArchflowEvent>> eventos = new LinkedBlockingQueue<>();

        @Override
        public int broadcast(String channel, ArchflowEvent event) {
            eventos.add(Map.entry(channel, event));
            return super.broadcast(channel, event);
        }
    }

    private static final String CONVERSA = "conv-form";
    private static final String CANAL = DefaultTenant.ID + ":" + CONVERSA;

    private StateManager stateManager;
    private FlowEngine engine;
    private InMemoryWorkflowRuntimeStore store;
    private ApprovalQueueService queue;
    private SpringWorkflowCrudController crud;
    private ConversationService service;
    private RegistryQueAnota registry;
    private SpringConversationController controller;
    private StepRecordingListener passos;
    private InMemoryFlowRepository flowRepository;
    private ConversationControllerImpl impl;
    private ConversationReplyService reply;
    private FormRegistry forms;
    private InMemorySuspendedConversationStore suspensas;

    @BeforeEach
    void monta() {
        flowRepository = new InMemoryFlowRepository();
        stateManager = new InMemoryStateManager();
        store = new InMemoryWorkflowRuntimeStore();
        // O registro de passos de verdade, ligado antes do motor como o servidor liga: é nele que a falha do passo
        // aparece na tela de execuções.
        passos = new StepRecordingListener(store);
        FlowLifecycleListeners.register(passos);
        engine = FlowEngineFactory.create(flowRepository, null, null, stateManager);
        queue = new ApprovalQueueService(stateManager, engine, Duration.ofHours(24), java.time.Clock.systemUTC(),
                null, store);

        suspensas = new InMemorySuspendedConversationStore();
        service = new DefaultConversationService(new ConversationManager(Duration.ofMinutes(30), suspensas));
        registry = new RegistryQueAnota();
        forms = InMemoryFormRegistry.withTemplates();
        impl = new ConversationControllerImpl(service, forms);
        LLMConfigResolver semAgente = mock(LLMConfigResolver.class);
        reply = new ConversationReplyService(service, registry, semAgente,
                new ResolvedLLMConfig("test", "m", 0.0, 256, 30, Map.of()));
        ConversationResumeService resume = new ConversationResumeService(impl, service, reply, queue, store,
                registry);
        controller = new SpringConversationController(impl, service, reply, resume, forms);

        // A fábrica do servidor, com o motor e as conversas resolvidos na execução — como no Spring.
        @SuppressWarnings("unchecked")
        ObjectProvider<FlowEngine> motor = mock(ObjectProvider.class);
        when(motor.getObject()).thenAnswer(i -> engine);
        DefaultFlowStepFactory factory = new DefaultFlowStepFactory(mock(ComponentCatalog.class),
                mock(DynamicWorkflowService.class), registry, stateManager, motor);
        factory.useConversationForms(resume);
        crud = new SpringWorkflowCrudController(store, new DefaultWorkflowDeserializer(factory), engine,
                flowRepository, new AuditTrail(InMemoryAuditRepository::new), mock(McpAgentHost.class));

        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/api/conversations/resume");
        request.setAttribute(JwtAuthenticationFilter.ATTR_USERNAME, "ana.cliente");
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
    }

    @AfterEach
    void desmonta() {
        FlowLifecycleListeners.unregister(passos);
        RequestContextHolder.resetRequestAttributes();
        registry.shutdown();
    }

    /** A conversa aberta no chat, do tenant padrão (a mensagem de abertura registra o dono). */
    private void abreConversa() {
        service.addMessage(new ConversationMessage(UUID.randomUUID().toString(), CONVERSA,
                ConversationMessage.Role.SYSTEM, "Conversa iniciada", Instant.now(),
                Map.of(SpringConversationController.TENANT_METADATA, DefaultTenant.ID)));
    }

    /** Os campos como o PropertyPanel grava ({@code formFields}). */
    private static List<Map<String, Object>> camposDoDesigner() {
        return List.of(
                Map.of("name", "email", "label", "E-mail", "type", "email", "required", true),
                Map.of("name", "plano", "label", "Plano", "type", "select", "required", true,
                        "options", List.of(Map.of("value", "pro", "label", "Pro"),
                                Map.of("value", "free", "label", "Free"))),
                Map.of("name", "qtd", "label", "Quantidade", "type", "number"));
    }

    /**
     * entrada → pedido (form) → ramo (condition sobre {@code ${pedido.plano}}) → pro | free — o documento como o
     * designer o salva, com as arestas dentro dos passos.
     */
    private String criaFluxo(List<Map<String, Object>> campos) throws Exception {
        Map<String, Object> config = new LinkedHashMap<>();
        config.put("formTitle", "Seus dados");
        config.put("formDescription", "Para abrir o pedido");
        config.put("formFields", campos);
        return salva(List.of(
                Map.of("id", "entrada", "type", "input", "componentId", "input",
                        "connections", List.of(Map.of("sourceId", "entrada", "targetId", "pedido"))),
                Map.of("id", "pedido", "type", "form", "componentId", "form", "label", "Dados do pedido",
                        "config", config,
                        "connections", List.of(Map.of("sourceId", "pedido", "targetId", "ramo"))),
                Map.of("id", "ramo", "type", "condition", "componentId", "condition",
                        "config", Map.of("conditionExpression", "${pedido.plano} == 'pro'"),
                        "connections", List.of(
                                Map.of("sourceId", "ramo", "targetId", "pro", "branch", "true"),
                                Map.of("sourceId", "ramo", "targetId", "free", "branch", "false"))),
                Map.of("id", "pro", "type", "output", "componentId", "output"),
                Map.of("id", "free", "type", "output", "componentId", "output")));
    }

    private String salva(List<Map<String, Object>> steps) throws Exception {
        // Ida e volta pelo JSON, como o documento chega do banco.
        ObjectMapper json = new ObjectMapper();
        @SuppressWarnings("unchecked")
        Map<String, Object> documento = json.readValue(json.writeValueAsString(Map.of(
                "metadata", Map.of("name", "Pedido"), "steps", steps)), Map.class);
        return String.valueOf(crud.create(new HashMap<>(documento)).getBody().get("id"));
    }

    private String executa(String workflowId, Map<String, Object> entrada) {
        return String.valueOf(crud.execute(workflowId, entrada).getBody().get("executionId"));
    }

    private Map<String, Object> aguardaRegistro(String executionId, String status) throws Exception {
        long prazo = System.currentTimeMillis() + 10_000;
        Map<String, Object> record = store.getExecution(DefaultTenant.ID, executionId);
        while (!status.equals(String.valueOf(record.get("status"))) && System.currentTimeMillis() < prazo) {
            Thread.sleep(20);
            record = store.getExecution(DefaultTenant.ID, executionId);
        }
        assertThat(record.get("status")).as("status do registro de %s: %s", executionId, record).isEqualTo(status);
        return record;
    }

    private ArchflowEvent aguardaEvento(ArchflowDomain domain, ArchflowEventType type) throws Exception {
        long prazo = System.currentTimeMillis() + 10_000;
        while (System.currentTimeMillis() < prazo) {
            Map.Entry<String, ArchflowEvent> e = registry.eventos.poll(100, TimeUnit.MILLISECONDS);
            if (e != null && CANAL.equals(e.getKey()) && e.getValue().getDomain() == domain
                    && e.getValue().getType() == type) {
                return e.getValue();
            }
        }
        throw new AssertionError("nenhum evento " + domain + "/" + type + " no canal " + CANAL);
    }

    @Test
    @DisplayName("o fluxo para no nó, a conversa espera o formulário e o chat o recebe; enviado, o fluxo segue com "
            + "os dados em ${pedido.campo}")
    void suspendeERetomaComOsDados() throws Exception {
        abreConversa();
        String workflowId = criaFluxo(camposDoDesigner());

        String executionId = executa(workflowId, Map.of(ExecutionKeys.CONVERSATION_ID, CONVERSA,
                "input", "quero assinar"));

        // A execução espera, durável, marcada como formulário.
        aguardaRegistro(executionId, "PAUSED");
        var estado = stateManager.loadState(executionId);
        assertThat(estado.getStatus()).isEqualTo(FlowStatus.AWAITING_APPROVAL);
        assertThat(estado.getVariables())
                .containsEntry(ExecutionKeys.APPROVAL_STEP_ID, "pedido")
                .containsEntry(ExecutionKeys.APPROVAL_KIND, ExecutionKeys.APPROVAL_KIND_FORM)
                .containsEntry(ExecutionKeys.APPROVAL_TITLE, "Seus dados");

        // A conversa espera o formulário do nó, ligada a esta execução e a este fluxo.
        var conversa = controller.getConversation(CONVERSA);
        assertThat(conversa.status()).isEqualTo("SUSPENDED");
        assertThat(conversa.executionId()).isEqualTo(executionId);
        assertThat(conversa.workflowId()).isEqualTo(workflowId);
        assertThat(conversa.formData().title()).isEqualTo("Seus dados");
        assertThat(conversa.formData().description()).isEqualTo("Para abrir o pedido");
        assertThat(conversa.formData().fields()).extracting(SpringConversationController.FormFieldDto::id)
                .containsExactly("email", "plano", "qtd");
        assertThat(conversa.formData().fields()).extracting(SpringConversationController.FormFieldDto::type)
                .containsExactly("EMAIL", "SELECT", "NUMBER");
        assertThat(conversa.formData().fields().get(1).options())
                .extracting(SpringConversationController.FormOptionDto::value).containsExactly("pro", "free");
        assertThat(conversa.formData().submitLabel()).as("vazio: o chat usa o rótulo traduzido").isEmpty();

        // O chat aberto recebe o formulário pelo stream, com o token e a execução.
        ArchflowEvent form = aguardaEvento(ArchflowDomain.INTERACTION, ArchflowEventType.FORM);
        assertThat(form.getData()).containsEntry("resumeToken", conversa.resumeToken())
                .containsEntry("executionId", executionId)
                .containsEntry("title", "Seus dados")
                .containsEntry("fields", conversa.formData().fields());

        // A fila de Aprovações não mostra nem decide um formulário: aprovar de lá seguiria sem os dados.
        assertThat(queue.listPending(DefaultTenant.ID)).isEmpty();
        String requestId = String.valueOf(estado.getVariables().get(ExecutionKeys.APPROVAL_REQUEST_ID));
        assertThatThrownBy(() -> queue.submitDecision(requestId,
                new ApprovalSubmitRequest(DefaultTenant.ID, "APPROVED", null, "gestor")))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("é um formulário da conversa " + CONVERSA);
        assertThat(stateManager.loadState(executionId).getStatus()).isEqualTo(FlowStatus.AWAITING_APPROVAL);

        // Enviado no chat: a execução retoma do nó, com os campos do formulário (o extra não entra no fluxo).
        Map<String, Object> enviado = new LinkedHashMap<>();
        enviado.put("email", "ana@exemplo.com");
        enviado.put("plano", "pro");
        enviado.put("qtd", 3);
        enviado.put("intruso", "não é campo");
        assertThat(controller.resume(new ResumeRequest(conversa.resumeToken(), enviado)).status())
                .isEqualTo("RESUMED");

        aguardaRegistro(executionId, "COMPLETED");
        Map<String, Object> variaveis = stateManager.loadState(executionId).getVariables();
        assertThat(variaveis.get("pedido")).as("a saída do nó Formulário")
                .isEqualTo(Map.of("email", "ana@exemplo.com", "plano", "pro", "qtd", 3));
        assertThat(variaveis.get("ramo")).as("${pedido.plano} chegou à condição")
                .asInstanceOf(org.assertj.core.api.InstanceOfAssertFactories.MAP)
                .containsEntry("branch", "true").containsEntry("result", true);
        assertThat(variaveis).containsKey("pro").doesNotContainKey("free");
        assertThat(variaveis).containsEntry(ExecutionKeys.APPROVAL_DECIDED_BY, "ana.cliente");

        // A resposta do fluxo chega ao chat, e a conversa volta a ser ativa.
        ArchflowEvent mensagem = aguardaEvento(ArchflowDomain.CHAT, ArchflowEventType.MESSAGE);
        assertThat(mensagem.getData()).containsEntry("role", "assistant");
        assertThat(String.valueOf(mensagem.getData().get("content"))).contains("ana@exemplo.com");
        assertThat(controller.getConversation(CONVERSA).status()).isEqualTo("ACTIVE");
        assertThat(service.getById(CONVERSA)).get().extracting(SuspendedConversation::getStatus)
                .isEqualTo(SuspendedConversation.ConversationStatus.RESUMED);
    }

    @Test
    @DisplayName("a espera sobrevive a um restart: outro motor, sobre o mesmo estado durável, retoma com o envio")
    void sobreviveAoRestart() throws Exception {
        abreConversa();
        String workflowId = criaFluxo(camposDoDesigner());
        String executionId = executa(workflowId, Map.of(ExecutionKeys.CONVERSATION_ID, CONVERSA));
        aguardaRegistro(executionId, "PAUSED");
        String token = controller.getConversation(CONVERSA).resumeToken();

        // "Restart": motor, fila e serviços novos; só o estado persistido e as conversas continuam.
        engine = FlowEngineFactory.create(flowRepository, null, null, stateManager);
        ApprovalQueueService fila = new ApprovalQueueService(stateManager, engine, Duration.ofHours(24),
                java.time.Clock.systemUTC(), null, store);
        ConversationResumeService retomada = new ConversationResumeService(impl, service, reply, fila, store,
                registry);
        SpringConversationController depois = new SpringConversationController(impl, service, reply, retomada,
                forms);

        depois.resume(new ResumeRequest(token, Map.of("email", "ana@exemplo.com", "plano", "free")));

        aguardaRegistro(executionId, "COMPLETED");
        Map<String, Object> variaveis = stateManager.loadState(executionId).getVariables();
        assertThat(variaveis.get("pedido")).isEqualTo(Map.of("email", "ana@exemplo.com", "plano", "free"));
        assertThat(variaveis).containsKey("free").doesNotContainKey("pro");
    }

    @Test
    @DisplayName("dois formulários seguidos: o segundo aparece no chat depois do envio do primeiro, sem erro para "
            + "quem enviou")
    void doisFormulariosSeguidos() throws Exception {
        abreConversa();
        String workflowId = salva(List.of(
                Map.of("id", "contato", "type", "form", "componentId", "form", "label", "Contato",
                        "config", Map.of("formTitle", "Contato", "formFields",
                                List.of(Map.of("name", "email", "type", "email", "required", true))),
                        "connections", List.of(Map.of("sourceId", "contato", "targetId", "entrega"))),
                Map.of("id", "entrega", "type", "form", "componentId", "form", "label", "Entrega",
                        "config", Map.of("formTitle", "Entrega", "formFields",
                                List.of(Map.of("name", "cep", "type", "text", "required", true))),
                        "connections", List.of(Map.of("sourceId", "entrega", "targetId", "fim"))),
                Map.of("id", "fim", "type", "output", "componentId", "output")));
        String executionId = executa(workflowId, Map.of(ExecutionKeys.CONVERSATION_ID, CONVERSA));
        aguardaRegistro(executionId, "PAUSED");
        aguardaEvento(ArchflowDomain.INTERACTION, ArchflowEventType.FORM);
        String primeiro = controller.getConversation(CONVERSA).resumeToken();

        assertThat(controller.resume(new ResumeRequest(primeiro, Map.of("email", "ana@exemplo.com"))).status())
                .isEqualTo("RESUMED");

        ArchflowEvent segundo = aguardaEvento(ArchflowDomain.INTERACTION, ArchflowEventType.FORM);
        assertThat(segundo.getData()).containsEntry("title", "Entrega");
        var conversa = controller.getConversation(CONVERSA);
        assertThat(conversa.status()).isEqualTo("SUSPENDED");
        assertThat(conversa.resumeToken()).isNotEqualTo(primeiro).isEqualTo(segundo.getData().get("resumeToken"));

        controller.resume(new ResumeRequest(conversa.resumeToken(), Map.of("cep", "01001-000")));
        aguardaRegistro(executionId, "COMPLETED");
        Map<String, Object> variaveis = stateManager.loadState(executionId).getVariables();
        assertThat(variaveis.get("contato")).isEqualTo(Map.of("email", "ana@exemplo.com"));
        assertThat(variaveis.get("entrega")).isEqualTo(Map.of("cep", "01001-000"));
        // A pausa no segundo formulário não manda a pessoa à fila de Aprovações.
        assertThat(service.getMessages(CONVERSA)).extracting(ConversationMessage::content)
                .noneMatch(m -> m.contains("aguarda outra decisão humana"));
    }

    @Test
    @DisplayName("cancelar a conversa que espera o formulário encerra a execução recusada, com o motivo; o envio "
            + "atrasado é recusado e o segundo cancelamento não muda nada")
    void cancelarAConversaEncerraAExecucao() throws Exception {
        abreConversa();
        String workflowId = criaFluxo(camposDoDesigner());
        String executionId = executa(workflowId, Map.of(ExecutionKeys.CONVERSATION_ID, CONVERSA));
        aguardaRegistro(executionId, "PAUSED");
        String token = controller.getConversation(CONVERSA).resumeToken();

        controller.cancel(CONVERSA);

        Map<String, Object> record = aguardaRegistro(executionId, "STOPPED");
        assertThat(String.valueOf(record.get("error")))
                .contains("Formulário «Seus dados» (pedido) não preenchido: a conversa foi cancelada")
                .contains("conversa " + CONVERSA + " cancelada");
        var estado = stateManager.loadState(executionId);
        assertThat(estado.getVariables())
                .containsEntry(ExecutionKeys.APPROVAL_DECISION, "REJECTED")
                .containsEntry(ExecutionKeys.APPROVAL_DECIDED_BY,
                        ApprovalQueueService.CONVERSATION_CANCELLED_DECIDER)
                .doesNotContainKey("pro").doesNotContainKey("free");
        assertThat(controller.getConversation(CONVERSA).status()).isEqualTo("CANCELLED");
        // A conversa disse "cancelada" — o aviso da fila ("a aprovação foi recusada") não sai nela.
        assertThat(service.getMessages(CONVERSA)).extracting(ConversationMessage::content)
                .noneMatch(m -> m.contains("foi recusada"));

        assertThatThrownBy(() -> controller.resume(new ResumeRequest(token, Map.of("email", "a@b.c",
                "plano", "pro")))).isInstanceOf(RuntimeException.class);
        controller.cancel(CONVERSA);
        assertThat(store.getExecution(DefaultTenant.ID, executionId).get("status")).isEqualTo("STOPPED");
        assertThat(stateManager.loadState(executionId).getVariables())
                .containsEntry(ExecutionKeys.APPROVAL_DECIDED_BY, ApprovalQueueService.CONVERSATION_CANCELLED_DECIDER);
    }

    @Test
    @DisplayName("envio e cancelamento simultâneos: um só vence — ou o fluxo segue com os dados, ou termina "
            + "recusado; nunca os dois")
    void envioECancelamentoSimultaneos() throws Exception {
        for (int rodada = 0; rodada < 5; rodada++) {
            String conversa = CONVERSA + "-" + rodada;
            service.addMessage(new ConversationMessage(UUID.randomUUID().toString(), conversa,
                    ConversationMessage.Role.SYSTEM, "Conversa iniciada", Instant.now(),
                    Map.of(SpringConversationController.TENANT_METADATA, DefaultTenant.ID)));
            String workflowId = criaFluxo(camposDoDesigner());
            String executionId = executa(workflowId, Map.of(ExecutionKeys.CONVERSATION_ID, conversa));
            aguardaRegistro(executionId, "PAUSED");
            String token = controller.getConversation(conversa).resumeToken();

            java.util.concurrent.CountDownLatch largada = new java.util.concurrent.CountDownLatch(1);
            var pool = java.util.concurrent.Executors.newFixedThreadPool(2);
            // A requisição (quem envia, o tenant) é da thread: cada uma recebe a mesma.
            var requisicao = RequestContextHolder.getRequestAttributes();
            var envio = pool.submit(() -> {
                RequestContextHolder.setRequestAttributes(requisicao);
                largada.await();
                return controller.resume(new ResumeRequest(token, Map.of("email", "a@b.c", "plano", "pro")));
            });
            var cancelamento = pool.submit(() -> {
                RequestContextHolder.setRequestAttributes(requisicao);
                largada.await();
                controller.cancel(conversa);
                return null;
            });
            largada.countDown();
            boolean enviou;
            try {
                envio.get(10, TimeUnit.SECONDS);
                enviou = true;
            } catch (java.util.concurrent.ExecutionException e) {
                enviou = false;
            }
            cancelamento.get(10, TimeUnit.SECONDS);
            pool.shutdown();

            aguardaRegistro(executionId, enviou ? "COMPLETED" : "STOPPED");
            Map<String, Object> variaveis = stateManager.loadState(executionId).getVariables();
            if (enviou) {
                assertThat(variaveis).containsKey("pro").containsEntry(ExecutionKeys.APPROVAL_DECIDED_BY, "ana.cliente");
            } else {
                assertThat(variaveis).doesNotContainKey("pro").containsEntry(ExecutionKeys.APPROVAL_DECIDED_BY,
                        ApprovalQueueService.CONVERSATION_CANCELLED_DECIDER);
            }
        }
    }

    @Test
    @DisplayName("formTimeoutMinutes: o prazo do nó vai ao estado durável e à conversa, e a varredura recusa por ele")
    void prazoProprioDoFormulario() throws Exception {
        abreConversa();
        Map<String, Object> config = new LinkedHashMap<>();
        config.put("formTitle", "Rápido");
        config.put("formFields", List.of(Map.of("name", "email", "type", "email")));
        config.put("formTimeoutMinutes", 30);
        String workflowId = salva(List.of(
                Map.of("id", "pedido", "type", "form", "componentId", "form", "config", config,
                        "connections", List.of(Map.of("sourceId", "pedido", "targetId", "fim"))),
                Map.of("id", "fim", "type", "output", "componentId", "output")));

        String executionId = executa(workflowId, Map.of(ExecutionKeys.CONVERSATION_ID, CONVERSA));
        aguardaRegistro(executionId, "PAUSED");

        var estado = stateManager.loadState(executionId);
        assertThat(estado.getVariables()).containsEntry(ExecutionKeys.APPROVAL_TIMEOUT, "PT30M");
        Instant pedido = Instant.parse(String.valueOf(estado.getVariables().get(ExecutionKeys.APPROVAL_REQUESTED_AT)));
        assertThat(queue.deadlineOf(estado)).as("30 min, não as 24 h globais").isEqualTo(pedido.plus(Duration.ofMinutes(30)));
        assertThat(service.getById(CONVERSA)).get().satisfies(s ->
                assertThat(Duration.between(s.getCreatedAt(), s.getExpiresAt()))
                        .isBetween(Duration.ofMinutes(29), Duration.ofMinutes(31)));

        // Vencido pelo relógio da fila (a mesma regra do sweeper), a execução termina recusada.
        ApprovalQueueService depois = new ApprovalQueueService(stateManager, engine, Duration.ofHours(24),
                java.time.Clock.fixed(pedido.plus(Duration.ofMinutes(31)), java.time.ZoneOffset.UTC), null, store);
        assertThat(depois.expireStale()).isEqualTo(1);
        aguardaRegistro(executionId, "STOPPED");
    }

    @Test
    @DisplayName("RCHFLW-302: enviado o formulário, a conversa ACTIVE não devolve mais o token, o formulário nem a "
            + "execução dele")
    void conversaRetomadaSemOFormularioConsumido() throws Exception {
        abreConversa();
        String workflowId = criaFluxo(camposDoDesigner());
        String executionId = executa(workflowId, Map.of(ExecutionKeys.CONVERSATION_ID, CONVERSA));
        aguardaRegistro(executionId, "PAUSED");
        String token = controller.getConversation(CONVERSA).resumeToken();

        controller.resume(new ResumeRequest(token, Map.of("email", "ana@exemplo.com", "plano", "pro")));
        aguardaRegistro(executionId, "COMPLETED");

        var conversa = controller.getConversation(CONVERSA);
        assertThat(conversa.status()).isEqualTo("ACTIVE");
        assertThat(conversa.resumeToken()).as("o token só leva a um 409").isNull();
        assertThat(conversa.formData()).isNull();
        assertThat(conversa.executionId()).isNull();
        // O fluxo de onde ela veio continua lá: é da conversa, não do formulário.
        assertThat(conversa.workflowId()).isEqualTo(workflowId);
    }

    @Test
    @DisplayName("RCHFLW-303: vencido o prazo, a varredura retira o formulário do chat aberto mesmo com a conversa já "
            + "vencida pelo próprio relógio, a execução diz 'formulário' e o envio atrasado é recusado em português, "
            + "sem o token")
    void prazoVencidoRetiraOFormularioDoChatAberto() throws Exception {
        abreConversa();
        Map<String, Object> config = new LinkedHashMap<>();
        config.put("formTitle", "Rápido");
        config.put("formFields", List.of(Map.of("name", "email", "type", "email")));
        config.put("formTimeoutMinutes", 30);
        String workflowId = salva(List.of(
                Map.of("id", "pedido", "type", "form", "componentId", "form", "config", config,
                        "connections", List.of(Map.of("sourceId", "pedido", "targetId", "fim"))),
                Map.of("id", "fim", "type", "output", "componentId", "output")));
        String executionId = executa(workflowId, Map.of(ExecutionKeys.CONVERSATION_ID, CONVERSA));
        aguardaRegistro(executionId, "PAUSED");
        aguardaEvento(ArchflowDomain.INTERACTION, ArchflowEventType.FORM);
        String token = controller.getConversation(CONVERSA).resumeToken();

        // A conversa é suspensa antes do pedido da execução, com o mesmo prazo: vence alguns milissegundos antes dele.
        // Quando a varredura passa, ela já está vencida pelo próprio relógio — e ninguém a leu (o chat só escuta).
        SuspendedConversation espera = suspensas.findById(CONVERSA).orElseThrow();
        suspensas.save(SuspendedConversation.builder()
                .conversationId(CONVERSA)
                .resumeToken(espera.getResumeToken())
                .workflowId(espera.getWorkflowId())
                .workflowExecutionId(espera.getWorkflowExecutionId())
                .form(espera.getForm())
                .createdAt(espera.getCreatedAt())
                .expiresAt(Instant.now().minusSeconds(1))
                .context(espera.getContext())
                .build());

        // A varredura no vencimento da execução, com o aviso às conversas ligado como no servidor.
        Instant pedido = Instant.parse(String.valueOf(stateManager.loadState(executionId).getVariables()
                .get(ExecutionKeys.APPROVAL_REQUESTED_AT)));
        ApprovalQueueService varredura = new ApprovalQueueService(stateManager, engine, Duration.ofHours(24),
                java.time.Clock.fixed(pedido.plus(Duration.ofMinutes(31)), java.time.ZoneOffset.UTC), null, store);
        new ConversationResumeService(impl, service, reply, varredura, store, registry);
        assertThat(varredura.expireStale()).isEqualTo(1);

        Map<String, Object> record = aguardaRegistro(executionId, "STOPPED");
        assertThat(String.valueOf(record.get("error")))
                .isEqualTo("Formulário «Rápido» (pedido) não preenchido: ninguém o enviou em 30 min (prazo do "
                        + "formulário)");

        // O chat aberto tira o formulário (interaction/cancel) e a transcrição diz por quê; a conversa volta a ATIVA.
        aguardaEvento(ArchflowDomain.INTERACTION, ArchflowEventType.CANCEL);
        assertThat(service.getMessages(CONVERSA)).extracting(ConversationMessage::content)
                .anyMatch(m -> m.startsWith("O prazo do formulário da execução " + executionId + " venceu sem envio")
                        && m.contains("o formulário foi retirado"))
                .noneMatch(m -> m.contains("aprovação"));
        var conversa = controller.getConversation(CONVERSA);
        assertThat(conversa.status()).isEqualTo("ACTIVE");
        assertThat(conversa.resumeToken()).isNull();

        // O formulário velho enviado de uma tela sem o aviso: recusa em português, sem expor o token na transcrição.
        assertThatThrownBy(() -> controller.resume(new ResumeRequest(token, Map.of("email", "a@b.c"))))
                .isInstanceOf(br.com.archflow.api.conversation.ConversationController.NotFoundException.class)
                .hasMessage("Formulário não encontrado ou expirado: o prazo dele venceu ou ele foi retirado da "
                        + "conversa.");
    }

    @Test
    @DisplayName("formTimeoutMinutes inválido recusa o fluxo antes do primeiro passo")
    void prazoInvalidoRecusado() throws Exception {
        abreConversa();
        Map<String, Object> config = new LinkedHashMap<>();
        config.put("formFields", List.of(Map.of("name", "email")));
        config.put("formTimeoutMinutes", "meia hora");
        String workflowId = salva(List.of(
                Map.of("id", "pedido", "type", "form", "componentId", "form", "config", config)));

        Map<String, Object> record = aguardaRegistro(executa(workflowId, Map.of(ExecutionKeys.CONVERSATION_ID,
                CONVERSA)), "FAILED");
        assertThat(String.valueOf(record.get("error"))).contains("formTimeoutMinutes").contains("maior que zero");
        assertThat(service.getById(CONVERSA)).isEmpty();
    }

    @Test
    @DisplayName("sem conversationId na entrada (Executar do editor, API, gatilho) o nó falha dizendo isso")
    void semConversaFalha() throws Exception {
        String workflowId = criaFluxo(camposDoDesigner());

        String executionId = executa(workflowId, Map.of("input", "sem conversa"));

        Map<String, Object> record = aguardaRegistro(executionId, "FAILED");
        // A falha do passo fica no registro da execução (o passo e o resumo), como a tela de execuções a mostra.
        assertThat(String.valueOf(record)).contains("só roda dentro de uma conversa")
                .contains(ExecutionKeys.CONVERSATION_ID);
        assertThat(stateManager.loadState(executionId).getVariables()).doesNotContainKey("pro");
        assertThat(queue.listPending(DefaultTenant.ID)).isEmpty();
    }

    @Test
    @DisplayName("conversa de que o tenant não é dono, ou que não existe, falha sem suspender nada")
    void conversaInexistenteFalha() throws Exception {
        String workflowId = criaFluxo(camposDoDesigner());

        String executionId = executa(workflowId, Map.of(ExecutionKeys.CONVERSATION_ID, "nao-existe"));

        Map<String, Object> record = aguardaRegistro(executionId, "FAILED");
        assertThat(String.valueOf(record)).contains("Conversa não encontrada neste tenant: nao-existe");
        assertThat(service.getById("nao-existe")).isEmpty();
    }

    @Test
    @DisplayName("Formulário sem campos é recusado antes do primeiro passo, nomeando o nó")
    void semCamposRecusado() throws Exception {
        abreConversa();
        String workflowId = criaFluxo(List.of());

        String executionId = executa(workflowId, Map.of(ExecutionKeys.CONVERSATION_ID, CONVERSA));

        Map<String, Object> record = aguardaRegistro(executionId, "FAILED");
        assertThat(String.valueOf(record.get("error")))
                .contains("\"Dados do pedido\" (pedido)")
                .contains("precisa de ao menos um campo");
        assertThat(service.getById(CONVERSA)).as("a conversa não foi suspensa").isEmpty();
    }
}
