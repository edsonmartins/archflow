package br.com.archflow.api.admin.observability;

import br.com.archflow.api.admin.observability.ObservabilityDtos.OverviewDto;
import br.com.archflow.api.admin.observability.impl.InMemoryTraceStore;
import br.com.archflow.api.admin.observability.impl.ObservabilityService;
import br.com.archflow.api.admin.observability.impl.TraceStoreRecorder;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/** Visão geral da observabilidade: taxas e tendência só com as execuções que terminaram (QA8, RCHFLW-255). */
@DisplayName("Visão geral — só as execuções que terminaram")
class VisaoGeralSoComTerminadasTest {

    private InMemoryTraceStore store;
    private ObservabilityService service;

    @BeforeEach
    void setUp() {
        store = new InMemoryTraceStore(100);
        service = new ObservabilityService(null, store, null, null);
    }

    private void grava(String id, String persona, long duracao, String status) {
        store.record(InMemoryTraceStore.trace(id, "acme", persona, "flow", "exec-" + id,
                Instant.now().minusSeconds(5), duracao, status, null, Map.of(), List.of()));
    }

    @Test
    @DisplayName("sem nenhuma terminada, finishedExecutionsToday é 0 (a tela mostra — em vez de 0.0% em vermelho)")
    void semTerminadas() {
        grava("p", "x", 100, TraceStoreRecorder.STATUS_PAUSED);
        grava("c", "x", 100, TraceStoreRecorder.STATUS_CANCELLED);

        OverviewDto o = service.getOverview("acme");

        assertThat(o.totalExecutionsToday()).isEqualTo(2);
        assertThat(o.finishedExecutionsToday()).isZero();
    }

    @Test
    @DisplayName("taxa de sucesso da persona é sobre OK + ERROR: pausada e cancelada não contam como falha")
    void taxaDaPersona() {
        grava("ok", "vendas", 100, TraceStoreRecorder.STATUS_OK);
        grava("p", "vendas", 100, TraceStoreRecorder.STATUS_PAUSED);
        grava("c", "vendas", 100, TraceStoreRecorder.STATUS_CANCELLED);

        OverviewDto o = service.getOverview("acme");

        assertThat(o.finishedExecutionsToday()).isEqualTo(1);
        assertThat(o.topPersonas()).singleElement().satisfies(p -> {
            assertThat(p.executionCount()).isEqualTo(3);
            assertThat(p.successRate()).isEqualTo(1.0);
        });
    }

    @Test
    @DisplayName("a tendência de latência ignora a duração parcial da pausada e da cancelada")
    void tendenciaSoComTerminadas() {
        grava("ok", "x", 40, TraceStoreRecorder.STATUS_OK);
        grava("c", "x", 9000, TraceStoreRecorder.STATUS_CANCELLED);
        grava("p", "x", 8000, TraceStoreRecorder.STATUS_PAUSED);

        OverviewDto o = service.getOverview("acme");

        assertThat(o.latencySparkline()).doesNotContain(9000d, 8000d).contains(40d);
    }
}
