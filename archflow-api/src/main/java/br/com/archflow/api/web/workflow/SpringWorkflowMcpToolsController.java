package br.com.archflow.api.web.workflow;

import br.com.archflow.api.config.WorkflowPermissionInterceptor;
import br.com.archflow.api.mcp.McpInspectionController;
import br.com.archflow.api.mcp.dto.McpInspectionDtos.McpToolDto;
import br.com.archflow.model.security.ApiKeyScope;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * As ferramentas de um servidor MCP para o painel do nó "MCP tool" do editor (RCHFLW-267).
 *
 * <p>O painel lia {@code /api/admin/mcp/servers/{nome}}, que o RCHFLW-233 fechou para ADMIN porque inspecionar sobe o
 * processo do servidor (o do Linktor com a chave do tenant no ambiente): o DESIGNER recebia 403 e não escolhia
 * ferramenta nenhuma. Esta é a rota do editor, ao lado de {@code /api/workflow/mcp-servers}, sem abrir a de
 * administração.</p>
 *
 * <p>Não tem a mesma regra do {@code /api/workflow/mcp-servers} (só autenticação): aquela lê a configuração, esta
 * conecta no servidor. Por isso exige {@code workflow:update} — quem configura o nó (DESIGNER e ADMIN); VIEWER e
 * EXECUTOR veem o painel só para leitura e continuariam subindo o processo, que é o que o RCHFLW-233 impediu. E só
 * aceita os servidores que o seletor do editor lista, e só devolve as ferramentas (nada de prompts nem resources).</p>
 *
 * <p>A lista aceita é a de {@link McpInspectionController#listServerNames()} — a mesma de que o seletor do editor é
 * montado, que respeita o tenant e o liga/desliga do Linktor. Conferida contra a lista do editor quando esta só tinha
 * o Linktor, a rota recusava com 404 os servidores de {@code archflow.mcp.servers}, que o ADMIN via antes.</p>
 */
@RestController
@RequestMapping("/api/workflow")
public class SpringWorkflowMcpToolsController {

    private final McpInspectionController inspection;
    private final boolean authEnabled;

    public SpringWorkflowMcpToolsController(McpInspectionController inspection,
                                            @Value("${archflow.security.auth.enabled:false}") boolean authEnabled) {
        this.inspection = inspection;
        this.authEnabled = authEnabled;
    }

    @GetMapping("/mcp-servers/{name}/tools")
    public ResponseEntity<?> tools(@PathVariable String name, HttpServletRequest request) {
        if (authEnabled) {
            Optional<Map<String, Object>> recusa = WorkflowPermissionInterceptor.refusal(request,
                    ApiKeyScope.WORKFLOW_UPDATE.getPermission());
            if (recusa.isPresent()) {
                return ResponseEntity.status(HttpStatus.FORBIDDEN).body(recusa.get());
            }
        }
        if (!inspection.listServerNames().contains(name)) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("error", "MCP server not registered: " + name, "status", 404));
        }
        List<McpToolDto> tools = inspection.introspect(name).tools();
        return ResponseEntity.ok(tools != null ? tools : List.of());
    }
}
