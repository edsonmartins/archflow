package br.com.archflow.api.admin.observability.impl;

import br.com.archflow.api.admin.observability.ObservabilityDtos.TraceDetailDto;
import org.h2.jdbcx.JdbcDataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.Statement;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * RCHFLW-238: os traces sumiam no restart (9 → 0) enquanto Execuções mantinha as 9. O store JDBC grava cada trace
 * sobre a migration real (V6_16) num H2 em modo PostgreSQL e, ao subir de novo, recarrega a janela.
 */
@DisplayName("JdbcTraceStore — traces sobrevivem a restart")
class JdbcTraceStoreTest {

    private JdbcDataSource dataSource;

    @BeforeEach
    void banco() throws Exception {
        dataSource = new JdbcDataSource();
        dataSource.setURL("jdbc:h2:mem:traces-" + UUID.randomUUID() + ";MODE=PostgreSQL;DB_CLOSE_DELAY=-1");
        String ddl;
        try (InputStream in = getClass().getResourceAsStream("/db/migration/V6_16__create_trace_records.sql")) {
            ddl = new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
        try (Connection c = dataSource.getConnection(); Statement st = c.createStatement()) {
            for (String statement : ddl.replaceAll("(?m)^--.*$", "").split(";")) {
                if (!statement.isBlank()) {
                    st.execute(statement);
                }
            }
        }
    }

    private static TraceDetailDto trace(String id, String tenant, String exec, Instant inicio, String status) {
        return InMemoryTraceStore.trace(id, tenant, null, "flow-1", exec, inicio, 120, status, null,
                Map.of("flow.name", "Triagem"),
                List.of(InMemoryTraceStore.span("span-" + id, null, "flow.execute", "INTERNAL", inicio, 120, status,
                        Map.of(), List.of())));
    }

    @Test
    @DisplayName("o que foi gravado volta depois do restart, com o status final da execução (pausa substituída)")
    void sobreviveAoRestart() {
        Instant agora = Instant.parse("2026-12-01T12:00:00Z");
        JdbcTraceStore antes = new JdbcTraceStore(dataSource, 50);
        antes.record(trace("trace-1", "acme", "exec-1", agora.minusSeconds(30), "OK"));
        antes.record(trace("trace-2", "acme", "exec-2", agora.minusSeconds(20), "PAUSED"));
        antes.record(trace("trace-2", "acme", "exec-2", agora.minusSeconds(20), "REJECTED"));
        antes.record(trace("trace-3", "beta", "exec-3", agora.minusSeconds(10), "ERROR"));

        JdbcTraceStore depois = new JdbcTraceStore(dataSource, 50);

        assertThat(depois.size()).isEqualTo(3);
        assertThat(depois.query("acme", null, null, null, null, null))
                .extracting(t -> t.traceId() + ":" + t.status())
                .containsExactly("trace-2:REJECTED", "trace-1:OK");
        TraceDetailDto lido = depois.findById("trace-1").orElseThrow();
        assertThat(lido.startedAt()).isEqualTo(agora.minusSeconds(30));
        assertThat(lido.attributes()).containsEntry("flow.name", "Triagem");
        assertThat(lido.spans()).hasSize(1);
        assertThat(depois.findLatestByExecutionId("beta", "exec-3")).isPresent();
    }

    @Test
    @DisplayName("recarrega só a janela mais recente e a tabela é podada para ela")
    void janela() throws Exception {
        Instant base = Instant.parse("2026-12-01T12:00:00Z");
        JdbcTraceStore store = new JdbcTraceStore(dataSource, 3);
        for (int i = 0; i < 5; i++) {
            store.record(trace("trace-" + i, "acme", "exec-" + i, base.plusSeconds(i), "OK"));
        }
        store.podar();

        assertThat(new JdbcTraceStore(dataSource, 3).query("acme", null, null, null, null, null))
                .extracting(t -> t.traceId())
                .containsExactly("trace-4", "trace-3", "trace-2");
        try (Connection c = dataSource.getConnection(); Statement st = c.createStatement();
             ResultSet rs = st.executeQuery("SELECT COUNT(*) FROM trace_records")) {
            rs.next();
            assertThat(rs.getInt(1)).isEqualTo(3);
        }
    }
}
