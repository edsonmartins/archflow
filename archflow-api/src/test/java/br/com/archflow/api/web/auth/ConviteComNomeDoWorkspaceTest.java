package br.com.archflow.api.web.auth;

import br.com.archflow.api.admin.dto.TenantDto.CreateTenantRequest;
import br.com.archflow.api.admin.impl.TenantControllerImpl;
import br.com.archflow.security.auth.WorkspaceUserService;
import br.com.archflow.security.auth.WorkspaceUserService.InvitationHint;
import br.com.archflow.security.auth.WorkspaceUserService.InvitationStatus;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * RCHFLW-298: o link de convite dizia "no workspace qa8-cliente" (e "__default__"), o id do tenant, em vez do nome
 * cadastrado.
 */
@DisplayName("Convite — o nome do workspace, não só o id (RCHFLW-298)")
class ConviteComNomeDoWorkspaceTest {

    private final WorkspaceUserService users = mock(WorkspaceUserService.class);
    private final TenantControllerImpl tenants = new TenantControllerImpl(false);
    private SpringInvitationController controller;

    @BeforeEach
    void monta() {
        tenants.createTenant(new CreateTenantRequest("QA8 Cliente", "qa8-cliente", "admin@qa8cliente.test",
                "Other", "starter", null, null, null));
        controller = new SpringInvitationController(users);
        controller.setTenants(tenants);
    }

    private void convite(String token, String tenantId) {
        when(users.invitationStatus(token)).thenReturn(InvitationStatus.VALID);
        when(users.invitationHint(token)).thenReturn(Optional.of(new InvitationHint("c***@empresa.com", tenantId)));
    }

    @Test
    @DisplayName("tenant cadastrado: o nome vem em workspaceName, e o id segue em workspace")
    void nomeCadastrado() {
        convite("u-1.segredo", "qa8-cliente");

        assertThat(controller.status("u-1.segredo"))
                .containsEntry("status", "VALID")
                .containsEntry("email", "c***@empresa.com")
                .containsEntry("workspace", "qa8-cliente")
                .containsEntry("workspaceName", "QA8 Cliente");
    }

    @Test
    @DisplayName("tenant sem cadastro (o padrão): só o id — o rótulo dele é da tela")
    void semCadastro() {
        convite("u-2.segredo", "__default__");

        assertThat(controller.status("u-2.segredo"))
                .containsEntry("workspace", "__default__")
                .doesNotContainKey("workspaceName");
    }
}
