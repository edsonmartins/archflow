package br.com.archflow.api.web.workflow;

import br.com.archflow.api.agent.mcp.McpAgentHost;
import br.com.archflow.api.audit.AuditTrail;
import br.com.archflow.api.config.TenantContext;
import br.com.archflow.engine.api.FlowEngine;
import br.com.archflow.engine.core.StateManager;
import br.com.archflow.model.engine.DefaultExecutionContext;
import br.com.archflow.model.engine.ExecutionContext;
import br.com.archflow.model.engine.ExecutionKeys;
import br.com.archflow.model.flow.FlowResult;
import br.com.archflow.model.flow.FlowState;
import br.com.archflow.observability.audit.AuditAction;
import dev.langchain4j.memory.chat.MessageWindowChatMemory;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * In-memory execution history controller for development and demos.
 *
 * <p>Lista, detalhe, cancelamento e retomada só enxergam as execuções do tenant da requisição; a de
 * outro tenant responde 404 (RCHFLW-73).
 */
@RestController
@RequestMapping("/api/executions")
public class SpringExecutionController {

    private final WorkflowRuntimeStore store;
    private final FlowEngine flowEngine;
    private final StateManager stateManager;
    /** Nulo numa instalação sem MCP: o nó falha dizendo isso, e o resto do fluxo segue existindo. */
    private final McpAgentHost mcpAgentHost;

    /** O consumo de modelo medido (RCHFLW-75); {@code null} numa montagem sem registro. */
    private volatile br.com.archflow.api.usage.RegistroDeUso registroDeUso;

    public SpringExecutionController(WorkflowRuntimeStore store, FlowEngine flowEngine,
                                     StateManager stateManager, McpAgentHost mcpAgentHost) {
        this.store = store;
        this.flowEngine = flowEngine;
        this.stateManager = stateManager;
        this.mcpAgentHost = mcpAgentHost;
    }

    /**
     * A fila, para o detalhe dizer que o pedido aberto já venceu pela mesma regra dela; {@code null}
     * numa montagem sem fila de aprovações.
     */
    private volatile br.com.archflow.api.approval.impl.ApprovalQueueService approvalQueue;

    /**
     * A trilha de auditoria: parar uma execução é uma decisão com autor, e ela só existia no registro
     * da execução (RCHFLW-195 item 1). Sem bean, no-op.
     */
    private volatile AuditTrail auditTrail = AuditTrail.noop();

    /**
     * O trace, para o cancelamento pedido aqui entrar como "Cancelada" e não como erro (RCHFLW-210). Opcional: sem ele
     * o trace segue como antes.
     */
    private volatile br.com.archflow.api.admin.observability.impl.TraceStoreRecorder traces;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setTraces(br.com.archflow.api.admin.observability.impl.TraceStoreRecorder traces) {
        this.traces = traces;
    }

    private void marcarCancelamentoPedido(String executionId) {
        var recorder = traces;
        if (recorder != null) {
            recorder.marcarCancelamentoPedido(executionId);
        }
    }


    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setAuditTrail(AuditTrail auditTrail) {
        if (auditTrail != null) {
            this.auditTrail = auditTrail;
        }
    }

    private void auditarCancelamento(String id, Map<String, Object> execution) {
        Map<String, String> detalhes = new LinkedHashMap<>();
        detalhes.put("executionId", id);
        Object workflowId = execution.get("workflowId");
        if (workflowId != null) {
            detalhes.put("workflowId", String.valueOf(workflowId));
        }
        auditTrail.record(AuditAction.WORKFLOW_CANCELLED, "execution", id, true, null, detalhes);
    }

    /** Liga o prazo das aprovações ao detalhe da execução (RCHFLW-126). */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setApprovalQueue(br.com.archflow.api.approval.impl.ApprovalQueueService approvalQueue) {
        this.approvalQueue = approvalQueue;
    }

    /** Liga o uso medido no detalhe da execução. */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setRegistroDeUso(br.com.archflow.api.usage.RegistroDeUso registroDeUso) {
        this.registroDeUso = registroDeUso;
    }

    @GetMapping
    public List<Map<String, Object>> list(@RequestParam(required = false) String workflowId,
                                          @RequestParam(required = false) Integer limit) {
        // Filtering + limiting happen inside the store on the raw records, so a
        // bounded poll only deep-copies the survivors, not the whole history.
        return store.executions(TenantContext.currentTenantId(), workflowId, limit).stream()
                .map(SpringExecutionController::withoutStepOutputs)
                .toList();
    }

    /**
     * A listagem é sondada pela UI e não mostra passos; a saída gravada de cada passo (até ~4 KB,
     * ver {@code StepRecordingListener}) só serve ao detalhe. Sem tirá-la aqui, cada poll cresceria
     * passos × 4 KB por execução. Copia em vez de mutar: o contrato do store não promete cópia.
     */
    @SuppressWarnings("unchecked")
    static Map<String, Object> withoutStepOutputs(Map<String, Object> execution) {
        if (!(execution.get("steps") instanceof List<?> steps)
                || steps.stream().noneMatch(s -> s instanceof Map<?, ?> m && m.containsKey("output"))) {
            return execution;
        }
        List<Object> trimmed = new ArrayList<>(steps.size());
        for (Object step : steps) {
            if (step instanceof Map<?, ?> m && m.containsKey("output")) {
                Map<String, Object> copy = new LinkedHashMap<>((Map<String, Object>) m);
                copy.remove("output");
                trimmed.add(copy);
            } else {
                trimmed.add(step);
            }
        }
        Map<String, Object> copy = new LinkedHashMap<>(execution);
        copy.put("steps", trimmed);
        return copy;
    }

    @GetMapping("/{id}")
    public ResponseEntity<Map<String, Object>> get(@PathVariable String id) {
        String tenantId = TenantContext.currentTenantId();
        var execution = store.getExecution(tenantId, id);
        if (execution == null) {
            return ResponseEntity.notFound().build();
        }
        execution = withUsage(tenantId, id, execution);
        FlowState state = stateManager.loadState(id);
        if (state == null) {
            return ResponseEntity.ok(execution);
        }
        Map<String, Object> enriched = new LinkedHashMap<>(execution);
        // Enrich with the materialized dynamic tree, if any (design-0005 step 4).
        if (state.getExecutionPaths() != null && !state.getExecutionPaths().isEmpty()) {
            enriched.put("executionPaths", state.getExecutionPaths());
        }
        // Quem decidiu cada portão, lido do estado durável que o motor gravou sob o lock da
        // decisão — não do registro, que é diagnóstico. Sem isto nenhuma tela respondia "quem
        // autorizou isto" (RCHFLW-38).
        Object approvals = state.getVariables() != null
                ? state.getVariables().get(ExecutionKeys.APPROVAL_HISTORY) : null;
        if (approvals instanceof java.util.Collection<?> decided && !decided.isEmpty()) {
            enriched.put("approvals", decided);
        }
        // O pedido ainda aberto, para o detalhe levar direto à fila de Aprovações.
        if (ExecutionKeys.aguardaDecisaoHumana(state)) {
            Map<String, Object> pending = new LinkedHashMap<>();
            pending.put("requestId", String.valueOf(state.getVariables().get(ExecutionKeys.APPROVAL_REQUEST_ID)));
            Object stepId = state.getVariables().get(ExecutionKeys.APPROVAL_STEP_ID);
            if (stepId != null) {
                pending.put("stepId", String.valueOf(stepId));
            }
            // Um nó Formulário espera os dados na conversa, não uma decisão na fila (RCHFLW-253): o detalhe leva à
            // conversa — a fila não o mostra nem o decide.
            if (ExecutionKeys.APPROVAL_KIND_FORM.equals(
                    String.valueOf(state.getVariables().get(ExecutionKeys.APPROVAL_KIND)))) {
                pending.put("kind", ExecutionKeys.APPROVAL_KIND_FORM);
                if (state.getVariables().get(ExecutionKeys.APPROVAL_PROPOSAL) instanceof Map<?, ?> proposal
                        && proposal.get("conversationId") != null) {
                    pending.put("conversationId", String.valueOf(proposal.get("conversationId")));
                }
            }
            // Vencido e ainda não varrido, o pedido já saiu da fila: o detalhe não pode continuar
            // dizendo "aguardando decisão" e mandando decidir lá (RCHFLW-126). Quem recusa é só o
            // sweeper; aqui só se diz o que a fila já diz.
            var queue = approvalQueue;
            if (queue != null) {
                java.time.Instant deadline = queue.deadlineOf(state);
                if (deadline != null) {
                    pending.put("expiresAt", deadline.toString());
                }
                pending.put("expired", queue.isPendingExpired(state));
            }
            enriched.put("pendingApproval", pending);
        }
        return ResponseEntity.ok(enriched);
    }

    /**
     * O consumo de modelo da execução em {@code usage} (somando as retomadas): tokens e custo, com
     * {@code costCents}/{@code costReais} nulos quando não há preço declarado — a tela diz "sem preço",
     * nunca zero. Sem nada medido (fluxo que não chamou modelo, ou ainda não terminou), o campo não vem.
     */
    private Map<String, Object> withUsage(String tenantId, String id, Map<String, Object> execution) {
        var registro = registroDeUso;
        if (registro == null) {
            return execution;
        }
        return registro.daExecucao(tenantId, id).map(uso -> {
            Map<String, Object> usage = new LinkedHashMap<>();
            usage.put("inputTokens", uso.tokensEntrada());
            usage.put("outputTokens", uso.tokensSaida());
            usage.put("costCents", uso.custoCentavos());
            usage.put("costReais", uso.custoReais());
            usage.put("declaredCostUsd", uso.custoDeclaradoUsd());
            usage.put("withoutPrice", uso.execucoesSemPreco());
            // Os `provedor/modelo` chamados (RCHFLW-190): sem eles, "sem preço" não dizia de qual
            // modelo falta o preço. Vazia quando nenhum lançamento registrou o modelo.
            usage.put("models", uso.modelos());
            Map<String, Object> copy = new LinkedHashMap<>(execution);
            copy.put("usage", usage);
            return copy;
        }).orElse(execution);
    }

    /**
     * Cancels a running execution (design-0005 step 5). The engine keys active
     * runs by flow id, which equals the executionId (see the execute path), so we
     * cancel by id and mark the record CANCELLED.
     */
    @PostMapping("/{id}/cancel")
    public ResponseEntity<Map<String, Object>> cancel(@PathVariable String id) {
        String tenantId = TenantContext.currentTenantId();
        var execution = store.getExecution(tenantId, id);
        if (execution == null) {
            return ResponseEntity.notFound().build();
        }
        // Only running executions can be cancelled; terminal ones are returned
        // as-is (idempotent). The engine throws if the flow is no longer active,
        // so swallow the race where it finishes between the check and the cancel.
        if (!"RUNNING".equals(String.valueOf(execution.get("status")))) {
            return ResponseEntity.ok(execution);
        }
        // Antes do cancel: o fim que o motor grava (CANCELLED) entra no trace como cancelado, não como erro.
        marcarCancelamentoPedido(id);
        try {
            flowEngine.cancel(id);
        } catch (RuntimeException notActive) {
            // O motor não tinha a travessia: ela terminou entre a checagem e o cancelar, ou já desenrolou num
            // portão de aprovação e o PAUSED ainda não chegou ao registro. Aqui o registro não pode congelar —
            // o PAUSED e, depois da decisão, o desfecho real têm de chegar —, então vale a gravação de antes.
            store.completeExecution(id, "CANCELLED", null);
            auditarCancelamento(id, execution);
            return ResponseEntity.ok(store.getExecution(tenantId, id));
        }
        // O motor parou a travessia: o registro é marcado, e o fim tardio dela não o reescreve (RCHFLW-188, item 16).
        store.cancelExecution(id);
        auditarCancelamento(id, execution);
        return ResponseEntity.ok(store.getExecution(tenantId, id));
    }

    /**
     * Resumes a paused/awaiting execution (design-0005 step 5). Pre-checks the
     * saved state so obviously non-resumable runs get a fast 409; the engine
     * additionally requires the flow to be registered (done at execute time).
     */
    @PostMapping("/{id}/resume")
    public ResponseEntity<Map<String, Object>> resume(@PathVariable String id) {
        String tenantId = TenantContext.currentTenantId();
        var execution = store.getExecution(tenantId, id);
        if (execution == null) {
            return ResponseEntity.notFound().build();
        }
        FlowState state = stateManager.loadState(id);
        if (state == null) {
            return ResponseEntity.status(409).body(Map.<String, Object>of("error", "no saved state to resume"));
        }
        if (state.getStatus() == null || state.getStatus().isFinal()) {
            return ResponseEntity.status(409).body(
                    Map.<String, Object>of("error", "execution is in a final state and cannot be resumed"));
        }
        // Um portão à espera só sai pela fila de aprovações. O motor também recusa, mas de
        // forma assíncrona: o callback abaixo marcaria o registro FAILED com o pedido ainda
        // aberto na fila. Aqui ele nem chega a ser tocado.
        if (ExecutionKeys.aguardaDecisaoHumana(state)) {
            return ResponseEntity.status(409).body(Map.<String, Object>of(
                    "error", "execution is awaiting a human decision; decide it in the approval queue"));
        }

        ExecutionContext ctx = new DefaultExecutionContext(
                state.getTenantId(), "runner", id,
                MessageWindowChatMemory.builder().maxMessages(20).build());
        // Retomada monta um contexto novo. Sem o host aqui, um fluxo que parou para aprovação
        // humana justamente num nó de MCP falharia ao continuar — e o sintoma apareceria só depois
        // de alguém ter aprovado, que é o pior momento para descobrir.
        McpAgentHost.inject(ctx, mcpAgentHost);
        // Mark RUNNING BEFORE wiring the completion callback. resumeFlow runs on a
        // virtual thread, so a fast-failing resume could complete the record
        // terminally first; if markResumed then ran, it would overwrite the status
        // back to RUNNING and erase the error, leaving the run stuck forever.
        store.markResumed(id);
        flowEngine.resumeFlow(id, ctx).whenComplete((result, err) ->
                store.completeExecution(id, statusOf(result, err), errorOf(err)));

        return ResponseEntity.ok(store.getExecution(tenantId, id));
    }

    private static String statusOf(FlowResult result, Throwable err) {
        if (err != null || result == null) {
            return "FAILED";
        }
        return result.getStatus() != null ? result.getStatus().name() : "COMPLETED";
    }

    private static String errorOf(Throwable err) {
        if (err == null) {
            return null;
        }
        Throwable cause = err.getCause() != null ? err.getCause() : err;
        return cause.getMessage() != null ? cause.getMessage() : cause.toString();
    }
}
