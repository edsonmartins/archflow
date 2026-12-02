package br.com.archflow.api.auth.impl;

import br.com.archflow.api.auth.AuthController;
import br.com.archflow.api.auth.dto.LoginRequest;
import br.com.archflow.api.auth.dto.LoginResponse;
import br.com.archflow.api.auth.dto.MeResponse;
import br.com.archflow.api.auth.dto.RefreshTokenRequest;
import br.com.archflow.api.auth.dto.RefreshTokenResponse;
import br.com.archflow.api.audit.AuditTrail;
import br.com.archflow.model.tenant.DefaultTenant;
import br.com.archflow.observability.audit.AuditAction;
import br.com.archflow.security.auth.AuthService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * Default implementation of {@link AuthController}.
 *
 * <p>This implementation uses the {@link AuthService} for authentication operations.
 * It can be used directly or wrapped by framework-specific adapters (Spring, etc.).</p>
 */
public class AuthControllerImpl implements AuthController {

    private static final Logger log = LoggerFactory.getLogger(AuthControllerImpl.class);

    private final AuthService authService;
    private final long accessTokenExpirationSeconds;
    private volatile AuditTrail auditTrail = AuditTrail.noop();

    /**
     * Creates a new AuthControllerImpl.
     *
     * @param authService The authentication service
     * @param accessTokenExpirationSeconds Access token expiration in seconds
     */
    public AuthControllerImpl(AuthService authService, long accessTokenExpirationSeconds) {
        this.authService = authService;
        this.accessTokenExpirationSeconds = accessTokenExpirationSeconds;
    }

    /**
     * Creates a new AuthControllerImpl with default 15-minute token expiration.
     *
     * @param authService The authentication service
     */
    public AuthControllerImpl(AuthService authService) {
        this(authService, 15 * 60); // 15 minutes default
    }

    /** Audit event producer (login success/failure) — optional, no-op default. */
    public void setAuditTrail(AuditTrail auditTrail) {
        if (auditTrail != null) {
            this.auditTrail = auditTrail;
        }
    }

    @Override
    public LoginResponse login(LoginRequest request) {
        try {
            log.debug("Login attempt for user: {}", request.username());

            AuthService.AuthenticationResult result = authService.authenticate(
                    request.username(),
                    request.password()
            );

            log.info("User {} authenticated successfully", request.username());

            // A trilha do tenant de QUEM entrou, não o da requisição (RCHFLW-237): o login não leva token, e o
            // admin de outro tenant caía em __default__; com o token de outra sessão na mesma aba, caía na
            // trilha daquele tenant. Sem tenant no usuário, é o workspace padrão — o mesmo do token.
            String tenantDoUsuario = result.tenantId() != null && !result.tenantId().isBlank()
                    ? result.tenantId() : DefaultTenant.ID;
            auditTrail.record(result.userId(), result.username(), AuditAction.LOGIN_SUCCESS,
                    "auth", result.username(), true, null, Map.of(AuditTrail.CONTEXT_TENANT, tenantDoUsuario));

            return new LoginResponse(
                    result.accessToken(),
                    result.refreshToken(),
                    "Bearer",
                    accessTokenExpirationSeconds,
                    result.expiresAt(),
                    result.userId(),
                    result.username(),
                    result.email(),
                    Set.of(result.roles())
            );

        } catch (AuthService.AuthenticationException e) {
            log.warn("Authentication failed for user {}: {}", request.username(), e.getMessage());
            auditTrail.record(null, request.username(), AuditAction.LOGIN_FAILED,
                    "auth", request.username(), false, "Invalid username or password", null);
            throw new AuthenticationException(AuthenticationException.INVALID_CREDENTIALS,
                    "Invalid username or password", e);
        }
    }

    @Override
    public RefreshTokenResponse refreshToken(RefreshTokenRequest request) {
        try {
            log.debug("Token refresh requested");

            AuthService.AuthenticationResult result = authService.refreshToken(request.refreshToken());

            log.info("Token refreshed successfully for user: {}", result.username());

            return new RefreshTokenResponse(
                    result.accessToken(),
                    result.refreshToken(),
                    accessTokenExpirationSeconds,
                    result.expiresAt()
            );

        } catch (AuthService.AuthenticationException e) {
            log.warn("Token refresh failed: {}", e.getMessage());
            throw new AuthenticationException("Invalid or expired refresh token", e);
        }
    }

    @Override
    public void logout(String accessToken) {
        try {
            AuthService.UserInfo userInfo = authService.getUserInfoFromToken(accessToken);
            log.info("Logout requested for user: {}", userInfo.username());

            authService.logout(accessToken);

            log.info("User {} logged out successfully", userInfo.username());

        } catch (AuthService.AuthenticationException e) {
            log.warn("Logout failed: {}", e.getMessage());
            throw new AuthenticationException("Invalid token", e);
        }
    }

    @Override
    public MeResponse me(String accessToken) {
        try {
            AuthService.UserInfo userInfo = authService.getUserInfoFromToken(accessToken);

            log.debug("Me request for user: {}", userInfo.username());

            return new MeResponse(
                    userInfo.userId(),
                    userInfo.username(),
                    userInfo.email(),
                    userInfo.roleSet(),
                    userInfo.enabled(),
                    userInfo.createdAt(),
                    userInfo.lastLoginAt()
            );

        } catch (AuthService.AuthenticationException e) {
            log.warn("Get user info failed: {}", e.getMessage());
            throw new AuthenticationException("Invalid token", e);
        }
    }
}
