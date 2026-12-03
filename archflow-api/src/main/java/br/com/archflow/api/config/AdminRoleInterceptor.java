package br.com.archflow.api.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.web.servlet.HandlerInterceptor;

import java.io.IOException;
import java.util.Collection;
import java.util.Map;

/**
 * Enforcement de role admin nos endpoints de administração
 * ({@code /api/admin/global/**} e {@code /api/admin/tenants/**}, fase 5.4 do
 * plano de homologação; depois workspace, Linktor e Brain Sentry — a lista está em
 * {@link AdminSecurityConfiguration#ADMIN_PATHS}): sem role {@code ADMIN}/{@code SUPERADMIN} no token,
 * a resposta é {@code 403} com corpo JSON claro.
 *
 * <p>As roles vêm do request attribute
 * {@link JwtAuthenticationFilter#ATTR_ROLES}, populado pelo filtro JWT que
 * roda antes de qualquer interceptor MVC.
 *
 * <p>Quando {@code archflow.security.auth.enabled=false} (dev/E2E sem login
 * wired) o interceptor deixa passar — em produção o
 * {@link ProductionReadinessGuard} já recusa o boot com auth desligada, então
 * não há como esta permissividade vazar para prod.
 */
public class AdminRoleInterceptor implements HandlerInterceptor {

    private static final Logger log = LoggerFactory.getLogger(AdminRoleInterceptor.class);

    private final boolean authEnabled;
    /** Só as escritas exigem admin; leituras passam com a autenticação ({@code /api/extensions}). */
    private final boolean writesOnly;
    private final ObjectMapper json = new ObjectMapper();

    public AdminRoleInterceptor(boolean authEnabled) {
        this(authEnabled, false);
    }

    public AdminRoleInterceptor(boolean authEnabled, boolean writesOnly) {
        this(authEnabled, writesOnly, false);
    }

    /**
     * @param platformOnly só o admin da plataforma (SUPERADMIN, ou ADMIN do tenant padrão — {@link TenantScope}):
     *                     tenants e configuração global valem para todos os tenants, e o ADMIN de um tenant cliente
     *                     criava tenants e desligava modelos da plataforma (RCHFLW-232, depois do #190).
     */
    public AdminRoleInterceptor(boolean authEnabled, boolean writesOnly, boolean platformOnly) {
        this.authEnabled = authEnabled;
        this.writesOnly = writesOnly;
        this.platformOnly = platformOnly;
    }

    private final boolean platformOnly;

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler)
            throws IOException {
        if (!authEnabled) {
            return true;
        }
        // Preflight CORS não carrega Authorization; o CorsRegistry responde.
        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) {
            return true;
        }
        if (writesOnly && ("GET".equalsIgnoreCase(request.getMethod())
                || "HEAD".equalsIgnoreCase(request.getMethod()))) {
            return true;
        }
        Object roles = request.getAttribute(JwtAuthenticationFilter.ATTR_ROLES);
        if (platformOnly) {
            if (TenantScope.isPlatformAdmin(request)) {
                return true;
            }
            log.warn("Denying platform administration {} {} to a tenant admin (roles: {}, tenant: {})",
                    request.getMethod(), request.getRequestURI(), roles,
                    request.getAttribute(JwtAuthenticationFilter.ATTR_TENANT));
            response.setStatus(HttpServletResponse.SC_FORBIDDEN);
            response.setContentType("application/json");
            response.getWriter().write(json.writeValueAsString(Map.of(
                    "error", "FORBIDDEN",
                    "message", "Platform administration requires the platform ADMIN role",
                    "status", 403)));
            return false;
        }
        if (roles instanceof Collection<?> collection) {
            for (Object role : collection) {
                if (isAdminRole(String.valueOf(role))) {
                    return true;
                }
            }
        }
        log.warn("Denying non-admin access to {} {} (roles: {})",
                request.getMethod(), request.getRequestURI(), roles);
        response.setStatus(HttpServletResponse.SC_FORBIDDEN);
        response.setContentType("application/json");
        response.getWriter().write(json.writeValueAsString(Map.of(
                "error", "FORBIDDEN",
                "message", "Administration endpoints require the ADMIN role",
                "status", 403)));
        return false;
    }

    /** {@code ADMIN}/{@code SUPERADMIN} (com ou sem prefixo {@code ROLE_}), case-insensitive. */
    static boolean isAdminRole(String role) {
        if (role == null) {
            return false;
        }
        String normalized = role.trim();
        if (normalized.regionMatches(true, 0, "ROLE_", 0, 5)) {
            normalized = normalized.substring(5);
        }
        return "ADMIN".equalsIgnoreCase(normalized) || "SUPERADMIN".equalsIgnoreCase(normalized);
    }
}
