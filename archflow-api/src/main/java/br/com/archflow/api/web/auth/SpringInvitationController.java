package br.com.archflow.api.web.auth;

import br.com.archflow.api.admin.dto.UserDto.AcceptInvitationRequest;
import br.com.archflow.api.admin.dto.UserDto.AcceptInvitationResponse;
import br.com.archflow.api.audit.AuditTrail;
import br.com.archflow.api.web.admin.SpringWorkspaceController;
import br.com.archflow.model.security.User;
import br.com.archflow.observability.audit.AuditAction;
import br.com.archflow.security.auth.WorkspaceUserService;
import br.com.archflow.security.auth.WorkspaceUserService.WorkspaceUserException;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.HashMap;
import java.util.Map;

/**
 * {@code POST /api/auth/invitations/accept}: o convidado define a senha e o login dele passa a
 * entrar (RCHFLW-85).
 *
 * <p>Público como o login: quem aceita ainda não tem credencial. O que autentica o pedido é o token
 * do link — de uso único, com validade, guardado só como hash.
 */
@RestController
@RequestMapping("/api/auth/invitations")
public class SpringInvitationController {

    private final WorkspaceUserService users;

    public SpringInvitationController(WorkspaceUserService users) {
        this.users = users;
    }

    private AuditTrail auditTrail = AuditTrail.noop();

    /** Trilha de auditoria (RCHFLW-237); opcional, no-op sem ela. */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setAuditTrail(AuditTrail auditTrail) {
        if (auditTrail != null) {
            this.auditTrail = auditTrail;
        }
    }

    @PostMapping("/accept")
    public AcceptInvitationResponse accept(@RequestBody(required = false) AcceptInvitationRequest request) {
        if (request == null) {
            throw new WorkspaceUserException(WorkspaceUserException.Code.BODY_REQUIRED, "Request body is required");
        }
        User user = users.acceptInvitation(request.token(), request.password());
        // Rota pública: o ator é o próprio convidado, e o tenant é o do convite — não há token na requisição
        // (RCHFLW-237). O token e a senha nunca vão para a trilha.
        Map<String, String> detalhes = new HashMap<>();
        if (user.getTenantId() != null) detalhes.put(AuditTrail.CONTEXT_TENANT, user.getTenantId());
        if (user.getEmail() != null) detalhes.put("email", user.getEmail());
        auditTrail.record(user.getId(), user.getUsername(), AuditAction.UPDATE, "invitation", user.getId(), true,
                null, detalhes);
        return new AcceptInvitationResponse(user.getUsername());
    }

    @ExceptionHandler(WorkspaceUserException.class)
    public ResponseEntity<Map<String, Object>> handleRefusal(WorkspaceUserException ex) {
        return SpringWorkspaceController.refusal(ex);
    }

    /**
     * {@code GET /api/auth/invitations/status?token=...} → {@code {"status": "VALID"|"INVALID"|"EXPIRED"}}. Pública
     * como o aceite: a página consulta ao abrir e avisa logo que o link já foi usado ou venceu (RCHFLW-241). Não
     * consome o convite. Com o link válido, diz para quem ele é — e-mail mascarado e workspace (QA8 RCHFLW-251).
     */
    @GetMapping("/status")
    public Map<String, String> status(@RequestParam(name = "token", required = false) String token) {
        Map<String, String> body = new java.util.LinkedHashMap<>();
        body.put("status", users.invitationStatus(token).name());
        users.invitationHint(token).ifPresent(hint -> {
            if (hint.maskedEmail() != null) body.put("email", hint.maskedEmail());
            if (hint.tenantId() != null) body.put("workspace", hint.tenantId());
        });
        return body;
    }
}
