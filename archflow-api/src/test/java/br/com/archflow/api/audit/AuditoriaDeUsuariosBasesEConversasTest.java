package br.com.archflow.api.audit;

import br.com.archflow.api.admin.dto.UserDto.InviteUserRequest;
import br.com.archflow.api.admin.dto.UserDto.UpdateRoleRequest;
import br.com.archflow.api.admin.dto.UserDto.AcceptInvitationRequest;
import br.com.archflow.api.admin.impl.TenantControllerImpl;
import br.com.archflow.api.admin.impl.WorkspaceControllerImpl;
import br.com.archflow.api.agent.mcp.TabelaDePrecos;
import br.com.archflow.api.auth.dto.LoginRequest;
import br.com.archflow.api.auth.impl.AuthControllerImpl;
import br.com.archflow.api.config.ImpersonationFilter;
import br.com.archflow.api.config.JwtAuthenticationFilter;
import br.com.archflow.api.conversation.ConversationController;
import br.com.archflow.api.conversation.ConversationReplyService;
import br.com.archflow.api.conversation.ConversationResumeService;
import br.com.archflow.api.knowledge.KnowledgeBase;
import br.com.archflow.api.knowledge.KnowledgeService;
import br.com.archflow.api.knowledge.SpringKnowledgeController;
import br.com.archflow.api.usage.InMemoryRepositorioDeUso;
import br.com.archflow.api.usage.RegistroDeUso;
import br.com.archflow.api.web.auth.SpringInvitationController;
import br.com.archflow.api.web.conversation.SpringConversationController;
import br.com.archflow.api.web.workflow.InMemoryWorkflowRuntimeStore;
import br.com.archflow.conversation.form.FormRegistry;
import br.com.archflow.conversation.service.ConversationService;
import br.com.archflow.model.security.Role;
import br.com.archflow.model.security.User;
import br.com.archflow.observability.audit.AuditAction;
import br.com.archflow.observability.audit.AuditEvent;
import br.com.archflow.observability.audit.AuditRepository;
import br.com.archflow.observability.audit.InMemoryAuditRepository;
import br.com.archflow.security.apikey.ApiKeyService;
import br.com.archflow.security.auth.AuthService;
import br.com.archflow.security.auth.InMemoryUserRepository;
import br.com.archflow.security.auth.WorkspaceUserService;
import br.com.archflow.security.password.PasswordService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.time.Duration;
import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * RCHFLW-237 — o que não entrava na trilha (convites, usuários, bases, documentos, conversas) e o login que caía na
 * trilha do tenant errado.
 */
@DisplayName("Auditoria: usuários, convites, bases, conversas e o tenant do login (RCHFLW-237)")
class AuditoriaDeUsuariosBasesEConversasTest {

    private static final String GAMA = "loja-gama";

    private InMemoryAuditRepository repo;
    private AuditTrail trail;

    @BeforeEach
    void setUp() {
        repo = new InMemoryAuditRepository();
        trail = new AuditTrail(() -> repo);
    }

    @AfterEach
    void tearDown() {
        RequestContextHolder.resetRequestAttributes();
    }

    private List<AuditEvent> eventos() {
        return repo.query(AuditRepository.AuditQuery.builder().limit(100));
    }

    /** Requisição de alguém autenticado no tenant dado (o que o filtro JWT e o ImpersonationFilter deixam). */
    private static void requisicao(String tenant, String userId) {
        var request = new MockHttpServletRequest("POST", "/api");
        request.setAttribute(ImpersonationFilter.ATTR_TENANT_ID, tenant);
        if (userId != null) request.setAttribute(JwtAuthenticationFilter.ATTR_USER_ID, userId);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
    }

    @Test
    @DisplayName("convidar, aceitar, trocar papel, revogar e remover entram na trilha do tenant do workspace")
    void ciclodoConvite() {
        var users = new InMemoryUserRepository();
        var passwords = new PasswordService(4);
        var service = new WorkspaceUserService(users, passwords, Duration.ofHours(72));
        User admin = new User();
        admin.setUsername("admin");
        admin.setEmail("admin@gama.com");
        admin.setTenantId(GAMA);
        admin.setPasswordHash(passwords.hash("x"));
        admin.addRole(Role.createAdminRole());
        users.save(admin);
        requisicao(GAMA, admin.getId());
        var controller = new WorkspaceControllerImpl(null, service, new InMemoryWorkflowRuntimeStore(),
                new RegistroDeUso(new InMemoryRepositorioDeUso(), TabelaDePrecos.vazia()), mock(ApiKeyService.class),
                new TenantControllerImpl(false));
        controller.setAuditTrail(trail);
        var aceite = new SpringInvitationController(service);
        aceite.setAuditTrail(trail);

        var convite = controller.inviteUser(new InviteUserRequest("ana@gama.com", "VIEWER"));
        RequestContextHolder.resetRequestAttributes();
        aceite.accept(new AcceptInvitationRequest(convite.invitationToken(), "senha-da-ana-123"));
        requisicao(GAMA, admin.getId());
        controller.updateUserRole(convite.user().id(), new UpdateRoleRequest("DESIGNER"));
        var outro = controller.inviteUser(new InviteUserRequest("bia@gama.com", "VIEWER"));
        var novoLink = controller.reissueInvite(outro.user().id());
        controller.revokeInvite(outro.user().id());
        controller.removeUser(convite.user().id());

        assertThat(eventos())
                .extracting(AuditEvent::getAction, AuditEvent::getResourceType, AuditEvent::getResourceId)
                .containsExactlyInAnyOrder(
                        tuple(AuditAction.CREATE, "invitation", convite.user().id()),
                        tuple(AuditAction.UPDATE, "invitation", convite.user().id()),
                        tuple(AuditAction.ROLE_ASSIGNED, "user", convite.user().id()),
                        tuple(AuditAction.CREATE, "invitation", outro.user().id()),
                        tuple(AuditAction.UPDATE, "invitation", outro.user().id()),
                        tuple(AuditAction.DELETE, "invitation", outro.user().id()),
                        tuple(AuditAction.DELETE, "user", convite.user().id()));
        assertThat(eventos()).allSatisfy(e ->
                assertThat(e.getContext()).containsEntry(AuditTrail.CONTEXT_TENANT, GAMA));
        // O token do link é credencial: nunca na trilha.
        assertThat(eventos()).allSatisfy(e ->
                assertThat(e.getContext().values())
                        .doesNotContain(convite.invitationToken(), novoLink.invitationToken()));
        // O novo link (QA8 RCHFLW-251) se distingue do aceite, que também é UPDATE do convite.
        assertThat(eventos()).filteredOn(e -> outro.user().id().equals(e.getResourceId())
                        && e.getAction() == AuditAction.UPDATE).singleElement()
                .satisfies(e -> assertThat(e.getContext()).containsEntry("change", "new-link")
                        .containsEntry("email", "bia@gama.com"));
        assertThat(eventos()).filteredOn(e -> e.getAction() == AuditAction.ROLE_ASSIGNED).singleElement()
                .satisfies(e -> assertThat(e.getContext()).containsEntry("role", "DESIGNER"));
    }

    @Test
    @DisplayName("login vai para a trilha do tenant de quem entrou, não do token que estava na aba")
    void loginNoTenantDoUsuario() {
        AuthService auth = mock(AuthService.class);
        var login = new AuthControllerImpl(auth, 900);
        login.setAuditTrail(trail);
        when(auth.authenticate("gama-admin", "s")).thenReturn(new AuthService.AuthenticationResult(
                "a", "r", "u-gama", "gama-admin", "Gama", "g@gama.com", new String[]{"ADMIN"}, 1000L, GAMA));
        when(auth.authenticate("admin", "s")).thenReturn(new AuthService.AuthenticationResult(
                "a", "r", "u-adm", "admin", "Admin", "a@x.com", new String[]{"ADMIN"}, 1000L, null));

        // Sem cabeçalho (o caso normal): antes gravava em __default__.
        login.login(new LoginRequest("gama-admin", "s"));
        // Com o token da gama ainda na aba: antes gravava na trilha da gama.
        requisicao(GAMA, "u-gama");
        login.login(new LoginRequest("admin", "s"));

        assertThat(eventos())
                .extracting(AuditEvent::getUsername, e -> e.getContext().get(AuditTrail.CONTEXT_TENANT))
                .containsExactlyInAnyOrder(tuple("gama-admin", GAMA), tuple("admin", "__default__"));
    }

    @Test
    @DisplayName("criar base e enviar documento entram na trilha")
    void baseEDocumento() {
        requisicao(GAMA, "u-1");
        KnowledgeService service = mock(KnowledgeService.class);
        when(service.createBase(eq(GAMA), any(), eq("Políticas")))
                .thenReturn(new KnowledgeBase("kb-1", GAMA, null, "Políticas", Instant.now()));
        when(service.ingest(GAMA, "kb-1", "file-1")).thenReturn(mock(KnowledgeService.IngestionSubmission.class));
        var controller = new SpringKnowledgeController(service);
        controller.setAuditTrail(trail);

        controller.create(new SpringKnowledgeController.CreateBaseRequest("Políticas", null));
        controller.ingest("kb-1", new SpringKnowledgeController.IngestRequest("file-1"));

        assertThat(eventos())
                .extracting(AuditEvent::getAction, AuditEvent::getResourceType, AuditEvent::getResourceId)
                .containsExactlyInAnyOrder(
                        tuple(AuditAction.CREATE, "knowledge_base", "kb-1"),
                        tuple(AuditAction.DATA_IMPORT, "knowledge_base", "kb-1"));
        assertThat(eventos()).allSatisfy(e ->
                assertThat(e.getContext()).containsEntry(AuditTrail.CONTEXT_TENANT, GAMA));
    }

    @Test
    @DisplayName("nova conversa entra na trilha")
    void conversa() {
        requisicao(GAMA, "u-1");
        var controller = new SpringConversationController(mock(ConversationController.class),
                mock(ConversationService.class), mock(ConversationReplyService.class),
                mock(ConversationResumeService.class), mock(FormRegistry.class));
        controller.setAuditTrail(trail);

        String id = controller.create().getBody().get("id");

        assertThat(eventos()).singleElement().satisfies(e -> {
            assertThat(e.getAction()).isEqualTo(AuditAction.CREATE);
            assertThat(e.getResourceType()).isEqualTo("conversation");
            assertThat(e.getResourceId()).isEqualTo(id);
            assertThat(e.getContext()).containsEntry(AuditTrail.CONTEXT_TENANT, GAMA);
        });
    }
}
