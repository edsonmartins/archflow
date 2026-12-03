package br.com.archflow.api.config;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("RCHFLW-232: tenants e configuração global só para o admin da plataforma")
class AdminDaPlataformaTest {

    private static MockHttpServletRequest request(String path, List<String> roles, String tokenTenant) {
        MockHttpServletRequest request = new MockHttpServletRequest("PUT", path);
        request.setAttribute(JwtAuthenticationFilter.ATTR_ROLES, roles);
        if (tokenTenant != null) {
            request.setAttribute(JwtAuthenticationFilter.ATTR_TENANT, tokenTenant);
        }
        return request;
    }

    @Test
    @DisplayName("ADMIN de tenant cliente → 403; ADMIN do tenant padrão (ou sem claim) e SUPERADMIN → passam")
    void soAdminDaPlataforma() throws Exception {
        AdminRoleInterceptor plataforma = new AdminRoleInterceptor(true, false, true);

        MockHttpServletResponse recusa = new MockHttpServletResponse();
        assertThat(plataforma.preHandle(request("/api/admin/global/models/x", List.of("ADMIN"), "acme"), recusa, null))
                .isFalse();
        assertThat(recusa.getStatus()).isEqualTo(403);
        assertThat(recusa.getContentAsString()).contains("platform ADMIN");

        assertThat(plataforma.preHandle(request("/api/admin/tenants", List.of("ADMIN"), null),
                new MockHttpServletResponse(), null)).isTrue();
        assertThat(plataforma.preHandle(request("/api/admin/tenants", List.of("ROLE_ADMIN"), TenantContext.DEFAULT_TENANT),
                new MockHttpServletResponse(), null)).isTrue();
        assertThat(plataforma.preHandle(request("/api/admin/tenants", List.of("SUPERADMIN"), "acme"),
                new MockHttpServletResponse(), null)).isTrue();
        assertThat(plataforma.preHandle(request("/api/admin/tenants", List.of("VIEWER"), null),
                new MockHttpServletResponse(), null)).isFalse();
    }

    @Test
    @DisplayName("o workspace continua aberto ao ADMIN do próprio tenant")
    void workspaceDoTenant() throws Exception {
        AdminRoleInterceptor admin = new AdminRoleInterceptor(true);
        assertThat(admin.preHandle(request("/api/admin/workspace/users", List.of("ADMIN"), "acme"),
                new MockHttpServletResponse(), null)).isTrue();
    }

    @Test
    @DisplayName("os caminhos da plataforma não estão mais na lista de qualquer ADMIN")
    void caminhos() {
        assertThat(AdminSecurityConfiguration.ADMIN_PATHS).doesNotContain("/api/admin/global/**", "/api/admin/tenants/**");
        assertThat(AdminSecurityConfiguration.PLATFORM_PATHS).contains("/api/admin/global/**", "/api/admin/tenants/**");
    }
}
