package br.com.archflow.api.web.conversation;

import br.com.archflow.api.approval.impl.ApprovalQueueService;
import br.com.archflow.api.config.ImpersonationFilter;
import br.com.archflow.api.config.JwtAuthenticationFilter;
import br.com.archflow.api.conversation.ConversationReplyService;
import br.com.archflow.api.conversation.ConversationResumeService;
import br.com.archflow.api.conversation.impl.ConversationControllerImpl;
import br.com.archflow.api.web.workflow.InMemoryWorkflowRuntimeStore;
import br.com.archflow.agent.streaming.EventStreamRegistry;
import br.com.archflow.conversation.ConversationManager;
import br.com.archflow.conversation.form.FormRegistry;
import br.com.archflow.conversation.form.InMemoryFormRegistry;
import br.com.archflow.conversation.message.ConversationMessage;
import br.com.archflow.conversation.service.ConversationService;
import br.com.archflow.conversation.service.DefaultConversationService;
import br.com.archflow.conversation.state.InMemorySuspendedConversationStore;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

/**
 * QA8 (RCHFLW-253): a lista de conversas mostrava o UUID como título e "—" como usuário. A conversa aberta pela
 * UI passa a guardar quem a abriu, e sem título próprio o título é a primeira fala do usuário.
 */
@DisplayName("Título e usuário da conversa na lista (QA8, RCHFLW-253)")
class TituloEUsuarioDaConversaTest {

    private SpringConversationController controller;

    @BeforeEach
    void setUp() {
        ConversationService service = new DefaultConversationService(
                new ConversationManager(Duration.ofMinutes(30), new InMemorySuspendedConversationStore()));
        ConversationReplyService reply = mock(ConversationReplyService.class);
        FormRegistry forms = InMemoryFormRegistry.withTemplates();
        ConversationControllerImpl impl = new ConversationControllerImpl(service, forms);
        ConversationResumeService resume = new ConversationResumeService(impl, service, reply,
                mock(ApprovalQueueService.class), new InMemoryWorkflowRuntimeStore(), mock(EventStreamRegistry.class));
        controller = new SpringConversationController(impl, service, reply, resume, forms);
    }

    @AfterEach
    void limpa() {
        RequestContextHolder.resetRequestAttributes();
    }

    private <T> T como(String usuario, Callable<T> acao) throws Exception {
        MockHttpServletRequest req = new MockHttpServletRequest("GET", "/api/conversations");
        req.addHeader(ImpersonationFilter.HEADER_TENANT, "tenant-a");
        if (usuario != null) {
            req.setAttribute(JwtAuthenticationFilter.ATTR_USERNAME, usuario);
        }
        AtomicReference<T> resultado = new AtomicReference<>();
        AtomicReference<Exception> falha = new AtomicReference<>();
        new ImpersonationFilter(false).doFilter(req, new MockHttpServletResponse(), (rq, rs) -> {
            RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(req));
            try {
                resultado.set(acao.call());
            } catch (Exception e) {
                falha.set(e);
            } finally {
                RequestContextHolder.resetRequestAttributes();
            }
        });
        if (falha.get() != null) {
            throw falha.get();
        }
        return resultado.get();
    }

    @Test
    @DisplayName("a conversa da UI traz quem a abriu e a primeira fala como título")
    void usuarioETituloDaPrimeiraFala() throws Exception {
        String id = como("maria", () -> controller.create().getBody().get("id"));
        como("maria", () -> controller.sendMessage(id,
                new SpringConversationController.SendMessageRequest("Quero  rever\no pedido 42")));
        como("maria", () -> controller.sendMessage(id,
                new SpringConversationController.SendMessageRequest("segunda fala")));

        var conversa = como("maria", () -> controller.getConversation(id));
        assertThat(conversa.userId()).isEqualTo("maria");
        assertThat(conversa.title()).isEqualTo("Quero rever o pedido 42");
    }

    @Test
    @DisplayName("conversa ainda sem fala do usuário segue sem título; sem autenticação, sem usuário")
    void semFalaESemUsuario() throws Exception {
        String id = como(null, () -> controller.create().getBody().get("id"));

        var conversa = como(null, () -> controller.getConversation(id));
        assertThat(conversa.title()).isNull();
        assertThat(conversa.userId()).isNull();
    }

    @Test
    @DisplayName("o título derivado é cortado")
    void tituloCortado() {
        String longo = "x".repeat(200);
        String titulo = SpringConversationController.derivedTitle(List.of(new ConversationMessage("m1", "c1",
                ConversationMessage.Role.USER, longo, Instant.now(), Map.of())));
        assertThat(titulo).hasSize(SpringConversationController.DERIVED_TITLE_MAX_LENGTH).endsWith("…");
    }
}
