package br.com.archflow.api.admin.observability;

import br.com.archflow.agent.streaming.EventStreamRegistry;
import br.com.archflow.api.admin.observability.impl.InMemoryTraceStore;
import br.com.archflow.api.admin.observability.impl.ObservabilityService;
import br.com.archflow.api.stream.SpringStreamController;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.Clock;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * RCHFLW-291: "Streams ativos" da Visão geral contava a instalação inteira — o ADMIN de um tenant cliente e o admin
 * da plataforma viam 4 no mesmo instante, enquanto os demais números já saíam recortados pelo tenant.
 */
@DisplayName("Visão geral — streams ativos recortados pelo tenant (RCHFLW-291)")
class StreamsAtivosPorTenantTest {

    private final EventStreamRegistry registry = new EventStreamRegistry();

    @AfterEach
    void desliga() {
        registry.shutdown();
    }

    private int streams(String tenantId) {
        return new ObservabilityService(null, new InMemoryTraceStore(), null, registry, null, null,
                Clock.systemDefaultZone()).getOverview(tenantId).activeStreams();
    }

    @Test
    @DisplayName("o tenant vê os streams dele (o próprio e o da administração); 'todos' vê a soma")
    void recortePeloTenant() {
        registry.createEmitter("qa8-cliente", "sessao-1");
        registry.createEmitter(SpringStreamController.ADMIN_CHANNEL_TENANT, "qa8-cliente");
        registry.createEmitter("__default__", "sessao-2");
        registry.createEmitter("__default__", "sessao-3");
        registry.createEmitter(SpringStreamController.ADMIN_CHANNEL_TENANT, "__default__");
        // Encerrado não é ativo, como na contagem da instalação.
        registry.createEmitter("qa8-cliente", "sessao-fechada").complete();

        assertThat(streams("qa8-cliente")).isEqualTo(2);
        assertThat(streams("__default__")).isEqualTo(3);
        assertThat(streams(null)).as("admin da plataforma em Todos").isEqualTo(5);
    }
}
