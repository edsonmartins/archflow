package br.com.archflow.api.approval;

import br.com.archflow.api.approval.dto.ApprovalResponse;
import br.com.archflow.api.approval.dto.ApprovalSubmitRequest;
import br.com.archflow.api.approval.impl.ApprovalQueueService;
import br.com.archflow.api.flow.InMemoryStateManager;
import br.com.archflow.engine.api.FlowEngine;
import br.com.archflow.engine.core.StateManager;
import br.com.archflow.model.engine.ExecutionKeys;
import br.com.archflow.model.flow.Flow;
import br.com.archflow.model.flow.FlowResult;
import br.com.archflow.model.flow.FlowState;
import br.com.archflow.model.flow.FlowStatus;
import br.com.archflow.model.engine.ExecutionContext;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Set;
import java.util.concurrent.CompletableFuture;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * A fila de aprovações agora é derivada do estado durável dos fluxos e decide
 * pelo motor. O teste anterior exercitava um {@code ApprovalRegistry} em memória
 * que nenhum produtor alimentava — verificava um mecanismo que não era alcançado
 * em produção.
 */
@DisplayName("ApprovalQueueService — fila derivada do estado durável")
class ApprovalQueueServiceTest {

    /** Motor falso: registra as submissões e simula o consumo do requestId. */
    private static final class RecordingEngine implements FlowEngine {
        record Submission(String flowId, String requestId, boolean approved, Object payload,
                          String decidedBy, String comment, boolean edited) {}

        final List<Submission> submissions = new ArrayList<>();
        private final StateManager stateManager;
        RuntimeException failWith;
        /** Desfecho da retomada de uma aprovação; nulo = concluída sem resultado. */
        CompletableFuture<FlowResult> retomada;
        /** Marca a submissão corrente como edição — o que o motor real registra como EDITED. */
        private boolean editing;

        @Override
        public CompletableFuture<FlowResult> submitEditedApproval(String flowId, String requestId,
                                                                  Object editedPayload,
                                                                  String decidedBy, String comment) {
            editing = true;
            return submitApproval(flowId, requestId, true, editedPayload, decidedBy, comment);
        }

        RecordingEngine(StateManager stateManager) {
            this.stateManager = stateManager;
        }

        @Override
        public CompletableFuture<FlowResult> submitApproval(String flowId, String requestId,
                                                            boolean approved, Object editedPayload,
                                                            String decidedBy, String comment) {
            if (failWith != null) {
                throw failWith;
            }
            submissions.add(new Submission(flowId, requestId, approved, editedPayload,
                    decidedBy, comment, editing));
            editing = false;
            // Espelha o motor real: consome o requestId e tira o fluxo de
            // AWAITING_APPROVAL, então ele deixa de ser encontrável na fila.
            FlowState state = stateManager.loadState(flowId);
            Map<String, Object> vars = new HashMap<>(state.getVariables());
            vars.put(ExecutionKeys.APPROVAL_REQUEST_ID, "");
            stateManager.saveState(flowId, FlowState.builder()
                    .tenantId(state.getTenantId())
                    .flowId(state.getFlowId())
                    .status(approved ? FlowStatus.RUNNING : FlowStatus.STOPPED)
                    .currentStepId(state.getCurrentStepId())
                    .variables(vars)
                    .build());
            return approved && retomada != null ? retomada : CompletableFuture.completedFuture(null);
        }

        @Override public CompletableFuture<FlowResult> startFlow(String f, Map<String, Object> i) {
            throw new UnsupportedOperationException();
        }
        @Override public CompletableFuture<FlowResult> execute(Flow f, ExecutionContext c) {
            throw new UnsupportedOperationException();
        }
        @Override public CompletableFuture<FlowResult> resumeFlow(String f, ExecutionContext c) {
            throw new UnsupportedOperationException();
        }
        @Override public FlowStatus getFlowStatus(String flowId) {
            throw new UnsupportedOperationException();
        }
        @Override public void pause(String flowId) { }
        @Override public void cancel(String flowId) { }
        @Override public Set<String> getActiveFlows() { return Set.of(); }
    }

    private StateManager stateManager;
    private RecordingEngine engine;
    private ApprovalQueueService service;

    @BeforeEach
    void setUp() {
        stateManager = new InMemoryStateManager();
        engine = new RecordingEngine(stateManager);
        service = new ApprovalQueueService(stateManager, engine);
    }

    /** Grava um fluxo suspenso como o {@code requestApproval} do motor faria. */
    private void awaitingApproval(String flowId, String tenant, String requestId,
                                  String stepId, Instant requestedAt) {
        Map<String, Object> vars = new HashMap<>();
        vars.put(ExecutionKeys.APPROVAL_REQUEST_ID, requestId);
        vars.put(ExecutionKeys.APPROVAL_PROPOSAL, Map.of("text", "Draft reply"));
        vars.put(ExecutionKeys.APPROVAL_STEP_ID, stepId);
        vars.put(ExecutionKeys.APPROVAL_DESCRIPTION, "Approve outgoing draft");
        vars.put(ExecutionKeys.APPROVAL_REQUESTED_AT, requestedAt.toString());
        stateManager.saveState(flowId, FlowState.builder()
                .tenantId(tenant)
                .flowId(flowId)
                .status(FlowStatus.AWAITING_APPROVAL)
                .currentStepId(stepId)
                .variables(vars)
                .build());
    }

    @Test
    @DisplayName("lista por tenant, mais antigas primeiro, com proposta e descrição")
    void listPending() {
        Instant t0 = Instant.parse("2026-07-01T10:00:00Z");
        awaitingApproval("flow-a", "acme", "req-1", "step-1", t0);
        awaitingApproval("flow-b", "acme", "req-2", "step-2", t0.plusSeconds(60));
        awaitingApproval("flow-c", "beta", "req-3", "step-3", t0.plusSeconds(120));

        List<ApprovalResponse> list = service.listPending("acme");

        assertThat(list).extracting(ApprovalResponse::requestId).containsExactly("req-1", "req-2");
        assertThat(list.get(0).stepId()).isEqualTo("step-1");
        assertThat(list.get(0).description()).isEqualTo("Approve outgoing draft");
        assertThat(list.get(0).createdAt()).isEqualTo(t0);
        assertThat(list.get(0).proposal())
                .as("a proposta era descartada pelo motor; agora chega ao decisor")
                .isEqualTo(Map.of("text", "Draft reply"));
    }

    @Test
    @DisplayName("tenant 'all' (e ausente) atravessa todos os tenants")
    void listPendingAcrossTenants() {
        Instant t0 = Instant.parse("2026-07-01T10:00:00Z");
        awaitingApproval("flow-a", "acme", "req-1", "step-1", t0);
        awaitingApproval("flow-c", "beta", "req-3", "step-3", t0.plusSeconds(10));

        assertThat(service.listPending("all")).hasSize(2);
        assertThat(service.listPending(null)).hasSize(2);
        assertThat(service.listPending("acme")).hasSize(1);
        assertThat(service.pendingCount("ghost")).isZero();
    }

    @Test
    @DisplayName("fluxo em AWAITING_APPROVAL sem requestId vivo não polui a fila")
    void consumedRequestIsNotPending() {
        Instant t0 = Instant.parse("2026-07-01T10:00:00Z");
        awaitingApproval("flow-a", "acme", "", "step-1", t0);

        assertThat(service.listPending("acme")).isEmpty();
    }

    @Test
    @DisplayName("getDetail encontra por requestId, sem precisar do tenant")
    void getDetail() {
        awaitingApproval("flow-a", "acme", "req-1", "step-1", Instant.now());

        ApprovalResponse detail = service.getDetail("req-1");

        assertThat(detail.requestId()).isEqualTo("req-1");
        assertThat(detail.status()).isEqualTo("PENDING");
        assertThat(detail.flowId()).isEqualTo("flow-a");
    }

    @Test
    @DisplayName("getDetail de id desconhecido levanta NoSuchElementException")
    void getDetailUnknown() {
        assertThatThrownBy(() -> service.getDetail("ghost"))
                .isInstanceOf(NoSuchElementException.class);
    }

    @Test
    @DisplayName("APPROVED chega ao motor como aprovação e a fila esvazia")
    void submitApproved() {
        awaitingApproval("flow-a", "acme", "req-1", "step-1", Instant.now());

        ApprovalResponse resp = service.submitDecision("req-1",
                new ApprovalSubmitRequest("acme", "APPROVED", null, "alice"));

        assertThat(resp.status()).isEqualTo("APPROVED");
        assertThat(engine.submissions).singleElement().satisfies(s -> {
            assertThat(s.flowId()).isEqualTo("flow-a");
            assertThat(s.requestId()).isEqualTo("req-1");
            assertThat(s.approved()).isTrue();
            assertThat(s.payload()).isNull();
        });
        assertThat(service.pendingCount("acme")).isZero();
    }

    @Test
    @DisplayName("REJECTED chega ao motor como recusa")
    void submitRejected() {
        awaitingApproval("flow-a", "acme", "req-1", "step-1", Instant.now());

        ApprovalResponse resp = service.submitDecision("req-1",
                new ApprovalSubmitRequest("acme", "rejected", null, "bob"));

        assertThat(resp.status()).isEqualTo("REJECTED");
        assertThat(engine.submissions).singleElement()
                .satisfies(s -> assertThat(s.approved()).isFalse());
    }

    @Test
    @DisplayName("EDITED encaminha o payload editado ao motor")
    void submitEdited() {
        awaitingApproval("flow-a", "acme", "req-1", "step-1", Instant.now());

        ApprovalResponse resp = service.submitDecision("req-1",
                new ApprovalSubmitRequest("acme", "EDITED", Map.of("text", "Edited draft"), "carol"));

        assertThat(resp.status()).isEqualTo("EDITED");
        assertThat(engine.submissions).singleElement().satisfies(s -> {
            assertThat(s.approved()).isTrue();
            assertThat(s.payload()).isEqualTo(Map.of("text", "Edited draft"));
            // Como edição, não como "aprovado com payload": é o que a registra EDITED (RCHFLW-121)
            assertThat(s.edited()).isTrue();
        });
    }

    @Test
    @DisplayName("APPROVED não vai ao motor como edição")
    void submitApprovedIsNotAnEdit() {
        awaitingApproval("flow-a", "acme", "req-1", "step-1", Instant.now());

        service.submitDecision("req-1", new ApprovalSubmitRequest("acme", "APPROVED", null, "carol"));

        assertThat(engine.submissions).singleElement().satisfies(s -> assertThat(s.edited()).isFalse());
    }

    @Test
    @DisplayName("EDITED sem a proposta editada é recusado antes de tocar o motor")
    void submitEditedWithoutPayload() {
        awaitingApproval("flow-a", "acme", "req-1", "step-1", Instant.now());

        assertThatThrownBy(() -> service.submitDecision("req-1",
                new ApprovalSubmitRequest("acme", "EDITED", null, "carol")))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(engine.submissions).isEmpty();
    }

    @Test
    @DisplayName("decisão desconhecida é rejeitada antes de tocar o motor")
    void submitUnknownDecision() {
        awaitingApproval("flow-a", "acme", "req-1", "step-1", Instant.now());

        assertThatThrownBy(() -> service.submitDecision("req-1",
                new ApprovalSubmitRequest("acme", "MAYBE", null, "x")))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(engine.submissions).isEmpty();
    }

    @Test
    @DisplayName("submeter id desconhecido levanta NoSuchElementException")
    void submitUnknownRequest() {
        assertThatThrownBy(() -> service.submitDecision("ghost",
                new ApprovalSubmitRequest("acme", "APPROVED", null, "x")))
                .isInstanceOf(NoSuchElementException.class);
    }

    @Test
    @DisplayName("submeter duas vezes: a segunda não encontra mais o pendente")
    void submitTwice() {
        awaitingApproval("flow-a", "acme", "req-1", "step-1", Instant.now());
        service.submitDecision("req-1", new ApprovalSubmitRequest("acme", "APPROVED", null, "x"));

        assertThatThrownBy(() -> service.submitDecision("req-1",
                new ApprovalSubmitRequest("acme", "REJECTED", null, "x")))
                .isInstanceOf(NoSuchElementException.class);
        assertThat(engine.submissions).hasSize(1);
    }

    @Test
    @DisplayName("decisor e justificativa chegam ao motor para virar estado auditável")
    void deciderReachesTheEngine() {
        awaitingApproval("flow-a", "acme", "req-1", "step-1", Instant.now());

        service.submitDecision("req-1", new ApprovalSubmitRequest(
                "acme", "REJECTED", null, "bob", "o serviço está em janela de pico"));

        assertThat(engine.submissions).singleElement().satisfies(s -> {
            assertThat(s.decidedBy()).isEqualTo("bob");
            assertThat(s.comment()).isEqualTo("o serviço está em janela de pico");
        });
    }

    @Test
    @DisplayName("recusa do motor (corrida) vira IllegalStateException")
    void engineRejectionSurfaces() {
        awaitingApproval("flow-a", "acme", "req-1", "step-1", Instant.now());
        engine.failWith = new RuntimeException("Unknown approval requestId for flow flow-a");

        assertThatThrownBy(() -> service.submitDecision("req-1",
                new ApprovalSubmitRequest("acme", "APPROVED", null, "x")))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("req-1");
    }

    @DisplayName("expiração")
    @org.junit.jupiter.api.Nested
    class Expiry {

        private static final Instant NOW = Instant.parse("2026-07-25T12:00:00Z");
        private static final Duration TIMEOUT = Duration.ofHours(24);

        /** Serviço com relógio fixo — não é preciso esperar o prazo passar. */
        private ApprovalQueueService serviceAt(Instant now) {
            return new ApprovalQueueService(stateManager, engine, TIMEOUT,
                    java.time.Clock.fixed(now, java.time.ZoneOffset.UTC));
        }

        @Test
        @DisplayName("expiresAt = solicitada + prazo")
        void exposesTheDeadline() {
            Instant requested = NOW.minus(Duration.ofHours(1));
            awaitingApproval("flow-a", "acme", "req-1", "step-1", requested);

            assertThat(serviceAt(NOW).listPending("acme")).singleElement()
                    .satisfies(r -> assertThat(r.expiresAt()).isEqualTo(requested.plus(TIMEOUT)));
        }

        @Test
        @DisplayName("vencida sai da fila e não aceita mais decisão")
        void expiredIsNotActionable() {
            awaitingApproval("flow-a", "acme", "req-1", "step-1",
                    NOW.minus(Duration.ofHours(25)));
            ApprovalQueueService service = serviceAt(NOW);

            assertThat(service.listPending("acme")).isEmpty();
            assertThatThrownBy(() -> service.submitDecision("req-1",
                    new ApprovalSubmitRequest("acme", "APPROVED", null, "alice")))
                    .isInstanceOf(IllegalStateException.class)
                    // Em português: é o que a tela mostra a quem tentou decidir (RCHFLW-126)
                    .hasMessageContaining("prazo desta aprovação venceu");
            assertThat(engine.submissions)
                    .as("uma proposta vencida descreve um mundo que ja mudou")
                    .isEmpty();
        }

        @Test
        @DisplayName("vencida e ainda não varrida: o detalhe já diz EXPIRED, sem decisão")
        void expiredDetailBeforeTheSweep() {
            awaitingApproval("flow-a", "acme", "req-1", "step-1", NOW.minus(Duration.ofHours(25)));

            ApprovalResponse detail = serviceAt(NOW).getDetail("req-1");

            // Antes: PENDING até o sweeper passar, com a fila já vazia (RCHFLW-126)
            assertThat(detail.status()).isEqualTo("EXPIRED");
            assertThat(detail.decidedBy()).isNull();
            assertThat(engine.submissions).as("ler o detalhe não decide nada").isEmpty();
        }

        @Test
        @DisplayName("o próximo vencimento é o menor prazo futuro; os já vencidos não contam")
        void untilNextExpiryIsTheNearestFutureDeadline() {
            awaitingApproval("flow-a", "acme", "req-1", "step-1", NOW.minus(Duration.ofHours(25)));
            awaitingApproval("flow-b", "acme", "req-2", "step-1", NOW.minus(Duration.ofHours(23)));
            awaitingApproval("flow-c", "acme", "req-3", "step-1", NOW.minus(Duration.ofHours(1)));

            assertThat(serviceAt(NOW).untilNextExpiry()).contains(Duration.ofHours(1));
            assertThat(service.untilNextExpiry()).as("sem prazo, nada vence").isEmpty();
        }

        @Test
        @DisplayName("expireStale recusa as vencidas, identificando o timeout como decisor")
        void sweepRejectsExpired() {
            awaitingApproval("flow-a", "acme", "req-1", "step-1", NOW.minus(Duration.ofHours(25)));
            awaitingApproval("flow-b", "acme", "req-2", "step-1", NOW.minus(Duration.ofHours(1)));

            int expired = serviceAt(NOW).expireStale();

            assertThat(expired).isEqualTo(1);
            assertThat(engine.submissions).singleElement().satisfies(s -> {
                assertThat(s.requestId()).isEqualTo("req-1");
                assertThat(s.approved())
                        .as("timeout NUNCA pode virar aprovacao")
                        .isFalse();
                assertThat(s.decidedBy()).isEqualTo("system:timeout");
            });
        }

        @Test
        @DisplayName("sem prazo configurado nada expira e expiresAt fica nulo")
        void noTimeoutMeansNoExpiry() {
            awaitingApproval("flow-a", "acme", "req-1", "step-1",
                    NOW.minus(Duration.ofDays(365)));

            // `service` do setUp é construído sem timeout.
            assertThat(service.listPending("acme")).singleElement()
                    .satisfies(r -> assertThat(r.expiresAt()).isNull());
            assertThat(service.expireStale()).isZero();
            assertThat(engine.submissions).isEmpty();
        }

        @Test
        @DisplayName("estado sem instante de solicitação não expira — não há como calcular")
        void missingRequestedAtNeverExpires() {
            Map<String, Object> vars = new HashMap<>();
            vars.put(ExecutionKeys.APPROVAL_REQUEST_ID, "req-legado");
            stateManager.saveState("flow-legado", FlowState.builder()
                    .tenantId("acme").flowId("flow-legado")
                    .status(FlowStatus.AWAITING_APPROVAL).variables(vars).build());

            assertThat(serviceAt(NOW).listPending("acme")).hasSize(1);
            assertThat(serviceAt(NOW).expireStale()).isZero();
        }
    }

    @Test
    @DisplayName("recusada: a duração entra antes do fechamento do registro, que é a última escrita")
    void rejectionWritesTheDurationBeforeClosingTheRecord() {
        // O store JDBC solta o lock da execução no completeExecution terminal; uma escrita depois o
        // recriava, e cada recusa deixava um lock para sempre no processo (RCHFLW-127).
        var store = org.mockito.Mockito.mock(br.com.archflow.api.web.workflow.WorkflowRuntimeStore.class);
        ApprovalQueueService withRecords = new ApprovalQueueService(stateManager, engine, Duration.ZERO,
                java.time.Clock.systemUTC(), null, store);
        awaitingApproval("flow-a", "acme", "req-1", "step-1", Instant.now());

        withRecords.submitDecision("req-1", new ApprovalSubmitRequest("acme", "REJECTED", null, "diretor"));

        Set<String> writes = Set.of("recordStep", "recordDuration", "completeExecution", "markResumed");
        List<String> written = org.mockito.Mockito.mockingDetails(store).getInvocations().stream()
                .map(invocation -> invocation.getMethod().getName())
                .filter(writes::contains)
                .toList();
        assertThat(written).contains("recordDuration").last().isEqualTo("completeExecution");
    }

    @Test
    @DisplayName("construtor exige stateManager e flowEngine")
    void constructorRequiresCollaborators() {
        assertThatThrownBy(() -> new ApprovalQueueService(null, engine))
                .isInstanceOf(NullPointerException.class);
        assertThatThrownBy(() -> new ApprovalQueueService(stateManager, null))
                .isInstanceOf(NullPointerException.class);
    }

    /**
     * RCHFLW-195 item 1: a decisão humana (e a recusa do prazo) entra na trilha de auditoria. Antes só
     * existia no estado da execução — nenhuma linha de aprovação no af_audit_log.
     */
    @DisplayName("auditoria das decisões")
    @org.junit.jupiter.api.Nested
    class Auditoria {

        private final br.com.archflow.observability.audit.InMemoryAuditRepository trilha =
                new br.com.archflow.observability.audit.InMemoryAuditRepository();

        private List<br.com.archflow.observability.audit.AuditEvent> linhas() {
            return trilha.query(br.com.archflow.observability.audit.AuditRepository.AuditQuery.builder());
        }

        @Test
        @DisplayName("aprovar grava APPROVAL_APPROVED com o pedido, a execução, o tenant e o comentário")
        void aprovacao() {
            awaitingApproval("flow-a", "acme", "req-1", "step-1", Instant.now());
            service.setAuditTrail(new br.com.archflow.api.audit.AuditTrail(() -> trilha));

            service.submitDecision("req-1", new ApprovalSubmitRequest("acme", "APPROVED", null, "alice",
                    "nota fiscal conferida"));

            assertThat(linhas()).singleElement().satisfies(e -> {
                assertThat(e.getAction())
                        .isEqualTo(br.com.archflow.observability.audit.AuditAction.APPROVAL_APPROVED);
                assertThat(e.getResourceId()).isEqualTo("req-1");
                assertThat(e.getContext())
                        .containsEntry("requestId", "req-1")
                        .containsEntry("executionId", "flow-a")
                        .containsEntry("tenant", "acme")
                        .containsEntry("decidedBy", "alice")
                        .containsEntry("comment", "nota fiscal conferida");
            });
        }

        @Test
        @DisplayName("recusar grava APPROVAL_REJECTED")
        void recusa() {
            awaitingApproval("flow-a", "acme", "req-1", "step-1", Instant.now());
            service.setAuditTrail(new br.com.archflow.api.audit.AuditTrail(() -> trilha));

            service.submitDecision("req-1", new ApprovalSubmitRequest("acme", "REJECTED", null, "bob"));

            assertThat(linhas()).extracting(br.com.archflow.observability.audit.AuditEvent::getAction)
                    .containsExactly(br.com.archflow.observability.audit.AuditAction.APPROVAL_REJECTED);
        }

        @Test
        @DisplayName("a recusa do prazo grava APPROVAL_REJECTED em nome do timeout, no tenant do pedido")
        void prazo() {
            Instant now = Instant.parse("2026-07-25T12:00:00Z");
            awaitingApproval("flow-a", "acme", "req-1", "step-1", now.minus(Duration.ofHours(25)));
            ApprovalQueueService comPrazo = new ApprovalQueueService(stateManager, engine, Duration.ofHours(24),
                    java.time.Clock.fixed(now, java.time.ZoneOffset.UTC));
            comPrazo.setAuditTrail(new br.com.archflow.api.audit.AuditTrail(() -> trilha));

            assertThat(comPrazo.expireStale()).isEqualTo(1);

            assertThat(linhas()).singleElement().satisfies(e -> {
                assertThat(e.getAction())
                        .isEqualTo(br.com.archflow.observability.audit.AuditAction.APPROVAL_REJECTED);
                assertThat(e.getUsername()).isEqualTo("system:timeout");
                assertThat(e.getContext()).containsEntry("tenant", "acme").containsEntry("requestId", "req-1");
            });
        }
    }

    /**
     * Recusa, prazo e retomada que falha antes de começar encerram a execução sem nova travessia: o
     * motor não chama o {@code onFlowEnd}, e o trace PAUSED ficava "Aguardando aprovação" para sempre —
     * a Visão geral contava a execução como aguardando, fora das taxas.
     */
    @DisplayName("traces da observabilidade")
    @org.junit.jupiter.api.Nested
    class Traces {

        private final br.com.archflow.api.admin.observability.impl.InMemoryTraceStore traces =
                new br.com.archflow.api.admin.observability.impl.InMemoryTraceStore();
        private final br.com.archflow.api.admin.observability.impl.TraceStoreRecorder recorder =
                new br.com.archflow.api.admin.observability.impl.TraceStoreRecorder(traces);

        /** O que a travessia suspensa grava quando para no portão. */
        private void suspensa(String flowId, String tenant) {
            FlowResult pausa = org.mockito.Mockito.mock(FlowResult.class);
            org.mockito.Mockito.when(pausa.getStatus())
                    .thenReturn(br.com.archflow.model.enums.ExecutionStatus.PAUSED);
            org.mockito.Mockito.when(pausa.getErrors()).thenReturn(List.of());
            recorder.onFlowEnd(flowId, tenant, pausa, 12L);
        }

        private br.com.archflow.api.admin.observability.ObservabilityDtos.TraceSummaryDto unico(String tenant) {
            List<br.com.archflow.api.admin.observability.ObservabilityDtos.TraceSummaryDto> lista =
                    traces.query(tenant, null, null, null, null, null);
            assertThat(lista).hasSize(1);
            return lista.get(0);
        }

        @Test
        @DisplayName("recusar fecha o trace PAUSED como REJECTED (fora das taxas), com o motivo — RCHFLW-238")
        void recusa() {
            awaitingApproval("flow-a", "acme", "req-1", "step-1", Instant.now());
            suspensa("flow-a", "acme");
            service.setTraces(recorder);

            service.submitDecision("req-1", new ApprovalSubmitRequest("acme", "REJECTED", null, "bob"));

            assertThat(unico("acme")).satisfies(t -> {
                assertThat(t.status()).isEqualTo("REJECTED");
                assertThat(t.error()).startsWith("Recusado na aprovação");
            });
        }

        @Test
        @DisplayName("a recusa do prazo também fecha o trace, como REJECTED")
        void prazo() {
            Instant now = Instant.parse("2026-07-25T12:00:00Z");
            awaitingApproval("flow-a", "acme", "req-1", "step-1", now.minus(Duration.ofHours(25)));
            suspensa("flow-a", "acme");
            ApprovalQueueService comPrazo = new ApprovalQueueService(stateManager, engine, Duration.ofHours(24),
                    java.time.Clock.fixed(now, java.time.ZoneOffset.UTC));
            comPrazo.setTraces(recorder);

            assertThat(comPrazo.expireStale()).isEqualTo(1);

            assertThat(unico("acme").status()).isEqualTo("REJECTED");
        }

        @Test
        @DisplayName("retomada que falha antes da travessia fecha o trace com o erro")
        void retomadaFalha() {
            awaitingApproval("flow-a", "acme", "req-1", "step-1", Instant.now());
            suspensa("flow-a", "acme");
            engine.retomada = CompletableFuture.failedFuture(
                    new IllegalStateException("Max concurrent flows reached"));
            service.setTraces(recorder);

            service.submitDecision("req-1", new ApprovalSubmitRequest("acme", "APPROVED", null, "alice"));

            assertThat(unico("acme")).satisfies(t -> {
                assertThat(t.status()).isEqualTo("ERROR");
                assertThat(t.error()).isEqualTo("Max concurrent flows reached");
            });
        }

        @Test
        @DisplayName("aprovar não fecha a pausa: quem a substitui é o fim da retomada")
        void aprovacaoNaoFecha() {
            awaitingApproval("flow-a", "acme", "req-1", "step-1", Instant.now());
            suspensa("flow-a", "acme");
            service.setTraces(recorder);

            service.submitDecision("req-1", new ApprovalSubmitRequest("acme", "APPROVED", null, "alice"));

            assertThat(unico("acme").status()).isEqualTo("PAUSED");
        }
    }
}
