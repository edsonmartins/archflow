package br.com.archflow.api.web.conversation;

import br.com.archflow.agent.persistence.InMemoryFlowRepository;
import br.com.archflow.agent.streaming.ArchflowDomain;
import br.com.archflow.agent.streaming.ArchflowEvent;
import br.com.archflow.agent.streaming.ArchflowEventType;
import br.com.archflow.agent.streaming.EventStreamRegistry;
import br.com.archflow.api.agent.mcp.McpAgentHost;
import br.com.archflow.api.approval.impl.ApprovalQueueService;
import br.com.archflow.api.audit.AuditTrail;
import br.com.archflow.api.config.JwtAuthenticationFilter;
import br.com.archflow.api.conversation.ConversationFlowService;
import br.com.archflow.api.conversation.ConversationReplyService;
import br.com.archflow.api.conversation.ConversationResumeService;
import br.com.archflow.api.conversation.dto.ResumeRequest;
import br.com.archflow.api.conversation.impl.ConversationControllerImpl;
import br.com.archflow.api.flow.DefaultFlowStepFactory;
import br.com.archflow.api.flow.DefaultWorkflowDeserializer;
import br.com.archflow.api.flow.FlowEngineFactory;
import br.com.archflow.api.flow.InMemoryStateManager;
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
import br.com.archflow.engine.api.FlowEngine;
import br.com.archflow.engine.core.StateManager;
import br.com.archflow.langchain4j.provider.LLMConfigResolver;
import br.com.archflow.model.config.ResolvedLLMConfig;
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
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.time.Duration;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * Conversa ligada a um fluxo: escolhido ao criar a conversa, cada fala do usuário executa o fluxo — pelo mesmo
 * caminho do {@code POST /api/workflows/{id}/execute} — e a saída dele volta ao chat como a fala do assistente. Tudo
 * de verdade: o documento do designer passa pelo desserializador e pela fábrica do servidor, e o formulário no meio é
 * o nó {@code form} com o envio pelo {@code /resume} do chat.
 */
@DisplayName("Conversa ligada a um fluxo: a fala executa o fluxo e a saída volta ao chat")
class ConversaLigadaAoFluxoTest {

    /** Registry que guarda, em ordem, cada evento publicado e o canal em que saiu. */
    private static final class RegistryQueAnota extends EventStreamRegistry {
        final BlockingQueue<Map.Entry<String, ArchflowEvent>> eventos = new LinkedBlockingQueue<>();

        @Override
        public int broadcast(String channel, ArchflowEvent event) {
            eventos.add(Map.entry(channel, event));
            return super.broadcast(channel, event);
        }
    }

    private StateManager stateManager;
    private FlowEngine engine;
    private InMemoryWorkflowRuntimeStore store;
    private SpringWorkflowCrudController crud;
    private ConversationService service;
    private RegistryQueAnota registry;
    private SpringConversationController controller;
    private MockHttpServletRequest request;

    @BeforeEach
    void monta() {
        InMemoryFlowRepository flowRepository = new InMemoryFlowRepository();
        stateManager = new InMemoryStateManager();
        store = new InMemoryWorkflowRuntimeStore();
        engine = FlowEngineFactory.create(flowRepository, null, null, stateManager);
        ApprovalQueueService queue = new ApprovalQueueService(stateManager, engine, Duration.ofHours(24),
                java.time.Clock.systemUTC(), null, store);

        service = new DefaultConversationService(
                new ConversationManager(Duration.ofMinutes(30), new InMemorySuspendedConversationStore()));
        registry = new RegistryQueAnota();
        FormRegistry forms = InMemoryFormRegistry.withTemplates();
        ConversationControllerImpl impl = new ConversationControllerImpl(service, forms);
        // Sem modelo configurado: a conversa sem fluxo, que pede ao agente, responde com o erro da geração.
        ConversationReplyService reply = new ConversationReplyService(service, registry,
                mock(LLMConfigResolver.class), new ResolvedLLMConfig("test", "m", 0.0, 256, 30, Map.of()));
        ConversationResumeService resume = new ConversationResumeService(impl, service, reply, queue, store,
                registry);
        controller = new SpringConversationController(impl, service, reply, resume, forms);

        @SuppressWarnings("unchecked")
        ObjectProvider<FlowEngine> motor = mock(ObjectProvider.class);
        when(motor.getObject()).thenAnswer(i -> engine);
        DefaultFlowStepFactory factory = new DefaultFlowStepFactory(mock(ComponentCatalog.class),
                mock(DynamicWorkflowService.class), registry, stateManager, motor);
        factory.useConversationForms(resume);
        crud = new SpringWorkflowCrudController(store, new DefaultWorkflowDeserializer(factory), engine,
                flowRepository, new AuditTrail(InMemoryAuditRepository::new), mock(McpAgentHost.class));
        controller.setConversationFlows(new ConversationFlowService(service, store, crud, reply, resume));

        request = new MockHttpServletRequest("POST", "/api/conversations");
        request.setAttribute(JwtAuthenticationFilter.ATTR_USERNAME, "ana.cliente");
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
    }

    @AfterEach
    void desmonta() {
        RequestContextHolder.resetRequestAttributes();
        registry.shutdown();
    }

    private String salva(String nome, List<Map<String, Object>> steps) throws Exception {
        ObjectMapper json = new ObjectMapper();
        @SuppressWarnings("unchecked")
        Map<String, Object> documento = json.readValue(json.writeValueAsString(Map.of(
                "metadata", Map.of("name", nome), "steps", steps)), Map.class);
        return String.valueOf(crud.create(new HashMap<>(documento)).getBody().get("id"));
    }

    /** Entrada → Saída: a resposta é a própria fala. */
    private String fluxoEco() throws Exception {
        return salva("Eco", List.of(
                Map.of("id", "entrada", "type", "input", "componentId", "input",
                        "connections", List.of(Map.of("sourceId", "entrada", "targetId", "saida"))),
                Map.of("id", "saida", "type", "output", "componentId", "output")));
    }

    /** Entrada → Formulário (e-mail) → Saída. */
    private String fluxoComFormulario(List<Map<String, Object>> campos) throws Exception {
        Map<String, Object> config = new LinkedHashMap<>();
        config.put("formTitle", "Seu contato");
        config.put("formFields", campos);
        return salva("Cadastro", List.of(
                Map.of("id", "entrada", "type", "input", "componentId", "input",
                        "connections", List.of(Map.of("sourceId", "entrada", "targetId", "contato"))),
                Map.of("id", "contato", "type", "form", "componentId", "form", "label", "Contato",
                        "config", config,
                        "connections", List.of(Map.of("sourceId", "contato", "targetId", "saida"))),
                Map.of("id", "saida", "type", "output", "componentId", "output")));
    }

    private String criaConversa(String workflowId) {
        return controller.create(new SpringConversationController.CreateConversationRequest(workflowId))
                .getBody().get("id");
    }

    private ArchflowEvent aguardaEvento(String conversa, ArchflowDomain domain, ArchflowEventType type)
            throws Exception {
        String canal = DefaultTenant.ID + ":" + conversa;
        long prazo = System.currentTimeMillis() + 10_000;
        while (System.currentTimeMillis() < prazo) {
            Map.Entry<String, ArchflowEvent> e = registry.eventos.poll(100, TimeUnit.MILLISECONDS);
            if (e != null && canal.equals(e.getKey()) && e.getValue().getDomain() == domain
                    && e.getValue().getType() == type) {
                return e.getValue();
            }
        }
        throw new AssertionError("nenhum evento " + domain + "/" + type + " no canal " + canal);
    }

    private List<Map<String, Object>> execucoes(String workflowId) {
        return store.executions(DefaultTenant.ID, workflowId, null);
    }

    @Test
    @DisplayName("a fala executa o fluxo ligado, com ${input} = o texto, e a saída volta como a fala do assistente")
    void falaExecutaOFluxo() throws Exception {
        String workflowId = fluxoEco();
        String conversa = criaConversa(workflowId);

        var dto = controller.getConversation(conversa);
        assertThat(dto.linkedWorkflowId()).isEqualTo(workflowId);
        assertThat(dto.linkedWorkflowName()).isEqualTo("Eco");
        assertThat(dto.workflowId()).isEqualTo(workflowId);

        controller.sendMessage(conversa, new SpringConversationController.SendMessageRequest("olá, fluxo"));

        ArchflowEvent mensagem = aguardaEvento(conversa, ArchflowDomain.CHAT, ArchflowEventType.MESSAGE);
        // A primeira é a própria fala do usuário, publicada para os outros visualizadores.
        assertThat(mensagem.getData()).containsEntry("role", "user");
        mensagem = aguardaEvento(conversa, ArchflowDomain.CHAT, ArchflowEventType.MESSAGE);
        assertThat(mensagem.getData()).containsEntry("role", "assistant").containsEntry("content", "olá, fluxo");
        aguardaEvento(conversa, ArchflowDomain.CHAT, ArchflowEventType.END);

        // Uma execução de verdade, na tela de Execuções do fluxo, concluída.
        assertThat(execucoes(workflowId)).singleElement()
                .satisfies(e -> assertThat(e.get("status")).isEqualTo("COMPLETED"));
        assertThat(service.getMessages(conversa)).extracting(ConversationMessage::role, ConversationMessage::content)
                .endsWith(org.assertj.core.groups.Tuple.tuple(ConversationMessage.Role.USER, "olá, fluxo"),
                        org.assertj.core.groups.Tuple.tuple(ConversationMessage.Role.ASSISTANT, "olá, fluxo"));
    }

    @Test
    @DisplayName("o fluxo para num Formulário: o chat o recebe, a fala livre é recusada, e o envio leva a resposta "
            + "final ao chat")
    void formularioNoMeio() throws Exception {
        String workflowId = fluxoComFormulario(List.of(
                Map.of("name", "email", "label", "E-mail", "type", "email", "required", true)));
        String conversa = criaConversa(workflowId);

        controller.sendMessage(conversa, new SpringConversationController.SendMessageRequest("quero me cadastrar"));

        ArchflowEvent form = aguardaEvento(conversa, ArchflowDomain.INTERACTION, ArchflowEventType.FORM);
        assertThat(form.getData()).containsEntry("title", "Seu contato");
        // O fim da espera, sem fala: o chat para de "digitar" ao lado do formulário.
        aguardaEvento(conversa, ArchflowDomain.CHAT, ArchflowEventType.END);
        var dto = controller.getConversation(conversa);
        assertThat(dto.status()).isEqualTo("SUSPENDED");
        assertThat(execucoes(workflowId)).singleElement()
                .satisfies(e -> assertThat(e.get("status")).isEqualTo("PAUSED"));

        // Fala livre enquanto espera o formulário: recusada, sem gravar nem executar de novo.
        int antes = service.getMessages(conversa).size();
        assertThatThrownBy(() -> controller.sendMessage(conversa,
                new SpringConversationController.SendMessageRequest("e aí?")))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("espera o envio do formulário");
        assertThat(service.getMessages(conversa)).hasSize(antes);
        assertThat(execucoes(workflowId)).hasSize(1);

        controller.resume(new ResumeRequest(dto.resumeToken(), Map.of("email", "ana@exemplo.com")));

        ArchflowEvent resposta;
        do {
            resposta = aguardaEvento(conversa, ArchflowDomain.CHAT, ArchflowEventType.MESSAGE);
        } while (!"assistant".equals(resposta.getData().get("role")));
        // A saída é o formulário enviado ({email}): um texto só, que vai como texto.
        assertThat(resposta.getData()).containsEntry("content", "ana@exemplo.com");
        assertThat(controller.getConversation(conversa).status()).isEqualTo("ACTIVE");
        assertThat(execucoes(workflowId)).singleElement()
                .satisfies(e -> assertThat(e.get("status")).isEqualTo("COMPLETED"));
    }

    @Test
    @DisplayName("a execução que falha vira uma fala de erro no chat, com o motivo")
    void falhaDaExecucaoNoChat() throws Exception {
        // Formulário sem campos: recusado antes do primeiro passo.
        String workflowId = fluxoComFormulario(List.of());
        String conversa = criaConversa(workflowId);

        controller.sendMessage(conversa, new SpringConversationController.SendMessageRequest("oi"));

        ArchflowEvent erro = aguardaEvento(conversa, ArchflowDomain.CHAT, ArchflowEventType.ERROR);
        assertThat(String.valueOf(erro.getData().get("message")))
                .contains("falhou").contains("precisa de ao menos um campo");
        assertThat(service.getMessages(conversa)).last().extracting(ConversationMessage::role)
                .isEqualTo(ConversationMessage.Role.SYSTEM);
        assertThat(controller.getConversation(conversa).status()).isEqualTo("ACTIVE");
    }

    @Test
    @DisplayName("sem workflow:execute, a fala na conversa ligada é recusada (403) dizendo por quê, sem gravar nem "
            + "executar")
    void semPermissao() throws Exception {
        String workflowId = fluxoEco();
        String conversa = criaConversa(workflowId);
        ReflectionTestUtils.setField(controller, "authEnabled", true);
        request.setAttribute(JwtAuthenticationFilter.ATTR_ROLES, List.of("VIEWER"));
        int antes = service.getMessages(conversa).size();

        assertThatThrownBy(() -> controller.sendMessage(conversa,
                new SpringConversationController.SendMessageRequest("oi")))
                .hasMessageContaining("ligada ao fluxo " + workflowId)
                .hasMessageContaining("workflow:execute");
        var resposta = controller.handleForbidden(
                catchPermissionDenied(() -> controller.sendMessage(conversa,
                        new SpringConversationController.SendMessageRequest("oi"))));
        assertThat(resposta.getStatusCode().value()).isEqualTo(403);
        assertThat(service.getMessages(conversa)).hasSize(antes);
        assertThat(execucoes(workflowId)).isEmpty();

        // Com o papel que executa, a mesma fala roda o fluxo.
        request.setAttribute(JwtAuthenticationFilter.ATTR_ROLES, List.of("EXECUTOR"));
        controller.sendMessage(conversa, new SpringConversationController.SendMessageRequest("oi"));
        ArchflowEvent mensagem;
        do {
            mensagem = aguardaEvento(conversa, ArchflowDomain.CHAT, ArchflowEventType.MESSAGE);
        } while (!"assistant".equals(mensagem.getData().get("role")));
        assertThat(mensagem.getData()).containsEntry("content", "oi");
    }

    private static SpringConversationController.PermissionDeniedException catchPermissionDenied(Runnable r) {
        try {
            r.run();
        } catch (SpringConversationController.PermissionDeniedException e) {
            return e;
        }
        throw new AssertionError("esperava a recusa por permissão");
    }

    @Test
    @DisplayName("conversa sem fluxo: a fala continua pedindo a resposta ao agente, sem execução nenhuma")
    void semFluxoInalterada() throws Exception {
        String workflowId = fluxoEco();
        String conversa = controller.create().getBody().get("id");
        assertThat(controller.getConversation(conversa).linkedWorkflowId()).isNull();

        controller.sendMessage(conversa, new SpringConversationController.SendMessageRequest("oi"));

        // O agente sem modelo configurado: a geração falha — é o caminho do LLM, não o do fluxo.
        ArchflowEvent erro = aguardaEvento(conversa, ArchflowDomain.CHAT, ArchflowEventType.ERROR);
        assertThat(String.valueOf(erro.getData().get("message"))).startsWith("Falha ao gerar resposta");
        assertThat(execucoes(workflowId)).isEmpty();
    }

    @Test
    @DisplayName("fluxo apagado: a conversa diz isso no detalhe e no chat, e continua aberta")
    void fluxoApagado() throws Exception {
        String workflowId = fluxoEco();
        String conversa = criaConversa(workflowId);
        store.deleteWorkflow(DefaultTenant.ID, workflowId);

        var dto = controller.getConversation(conversa);
        assertThat(dto.linkedWorkflowId()).isEqualTo(workflowId);
        assertThat(dto.linkedWorkflowName()).as("sem nome: o fluxo não existe mais").isNull();

        controller.sendMessage(conversa, new SpringConversationController.SendMessageRequest("oi"));

        ArchflowEvent erro = aguardaEvento(conversa, ArchflowDomain.CHAT, ArchflowEventType.ERROR);
        assertThat(String.valueOf(erro.getData().get("message")))
                .contains("O fluxo " + workflowId).contains("não existe mais");
        assertThat(controller.getConversation(conversa).status()).isEqualTo("ACTIVE");
    }

    @Test
    @DisplayName("criar ligada a um fluxo que não existe no tenant é recusado, sem deixar conversa")
    void criarComFluxoInexistente() {
        int antes = service.listConversationIds(DefaultTenant.ID).size();

        assertThatThrownBy(() -> criaConversa("wf-nao-existe"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Fluxo não encontrado neste tenant: wf-nao-existe");
        assertThat(service.listConversationIds(DefaultTenant.ID)).hasSize(antes);
    }
}
