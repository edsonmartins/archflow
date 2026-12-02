package br.com.archflow.api.admin.observability.impl;

import br.com.archflow.api.admin.observability.ObservabilityDtos.TraceDetailDto;
import br.com.archflow.api.admin.observability.ObservabilityDtos.TraceSummaryDto;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * {@link InMemoryTraceStore} que sobrevive a restart (RCHFLW-238), sobre a tabela {@code trace_records}
 * (migration {@code V6_16__create_trace_records.sql}).
 *
 * <p>A memória continua sendo onde as consultas rodam — a tela e as métricas não mudam. Cada {@link #record} também
 * grava a linha (insert ou update pelo {@code trace_id}: o trace da pausa é substituído pelo da retomada) e, ao subir,
 * o store recarrega as {@code maxTraces} mais recentes. A tabela é podada para a mesma janela de tempos em tempos.</p>
 *
 * <p>A recarga acontece no primeiro uso, não no construtor: o bean nasce antes de o Flyway criar a tabela num banco
 * novo (o mesmo tropeço do RCHFLW-216). Uma falha do banco não derruba a execução que produziu o trace nem a tela:
 * vai para o log e o trace fica só em memória, como antes.</p>
 */
public class JdbcTraceStore extends InMemoryTraceStore {

    private static final Logger log = LoggerFactory.getLogger(JdbcTraceStore.class);
    /** Poda a tabela a cada tantas gravações (não a cada uma: o DELETE varre a janela). */
    static final int PODA_A_CADA = 100;

    private final DataSource dataSource;
    private final int maxTraces;
    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    private final AtomicInteger gravacoes = new AtomicInteger();
    /** Durante a recarga do banco o {@link #record} só preenche a memória. */
    private volatile boolean carregando;
    private volatile boolean carregado;
    private final Object cargaLock = new Object();

    public JdbcTraceStore(DataSource dataSource) {
        this(dataSource, 1000);
    }

    public JdbcTraceStore(DataSource dataSource, int maxTraces) {
        super(maxTraces);
        if (dataSource == null) {
            throw new IllegalArgumentException("dataSource cannot be null");
        }
        this.dataSource = dataSource;
        this.maxTraces = maxTraces;
    }

    @Override
    public void record(TraceDetailDto trace) {
        garantirCarregado();
        super.record(trace);
        if (carregando || trace == null || trace.traceId() == null || trace.traceId().isBlank()) {
            return;
        }
        try {
            gravar(trace);
            if (gravacoes.incrementAndGet() % PODA_A_CADA == 0) {
                podar();
            }
        } catch (SQLException | RuntimeException e) {
            log.warn("Trace {} não foi gravado no banco (fica só em memória): {}", trace.traceId(), e.getMessage());
        }
    }

    @Override
    public Optional<TraceDetailDto> findById(String traceId) {
        garantirCarregado();
        return super.findById(traceId);
    }

    @Override
    public Optional<TraceDetailDto> findLatestByExecutionId(String tenantId, String executionId) {
        garantirCarregado();
        return super.findLatestByExecutionId(tenantId, executionId);
    }

    @Override
    public List<TraceSummaryDto> query(String tenantId, String personaId, String status, String search,
                                       Instant from, Instant to) {
        garantirCarregado();
        return super.query(tenantId, personaId, status, search, from, to);
    }

    @Override
    public int size() {
        garantirCarregado();
        return super.size();
    }

    @Override
    public void clear() {
        garantirCarregado();
        super.clear();
        try (Connection conn = dataSource.getConnection();
             PreparedStatement ps = conn.prepareStatement("DELETE FROM trace_records")) {
            ps.executeUpdate();
        } catch (SQLException e) {
            throw new RuntimeException("Failed to clear trace_records", e);
        }
    }

    private void gravar(TraceDetailDto trace) throws SQLException {
        String payload = toJson(trace);
        Timestamp inicio = Timestamp.from(trace.startedAt() != null ? trace.startedAt() : Instant.now());
        try (Connection conn = dataSource.getConnection()) {
            try (PreparedStatement up = conn.prepareStatement(
                    "UPDATE trace_records SET tenant_id = ?, execution_id = ?, started_at = ?, status = ?, payload = ? "
                            + "WHERE trace_id = ?")) {
                up.setString(1, trace.tenantId());
                up.setString(2, trace.executionId());
                up.setTimestamp(3, inicio);
                up.setString(4, trace.status());
                up.setString(5, payload);
                up.setString(6, trace.traceId());
                if (up.executeUpdate() > 0) {
                    return;
                }
            }
            try (PreparedStatement ins = conn.prepareStatement(
                    "INSERT INTO trace_records (trace_id, tenant_id, execution_id, started_at, status, payload) "
                            + "VALUES (?, ?, ?, ?, ?, ?)")) {
                ins.setString(1, trace.traceId());
                ins.setString(2, trace.tenantId());
                ins.setString(3, trace.executionId());
                ins.setTimestamp(4, inicio);
                ins.setString(5, trace.status());
                ins.setString(6, payload);
                ins.executeUpdate();
            }
        }
    }

    /** Apaga o que passou da janela: tudo mais antigo que a {@code maxTraces}-ésima linha mais recente. */
    void podar() throws SQLException {
        try (Connection conn = dataSource.getConnection()) {
            Timestamp corte = null;
            try (PreparedStatement ps = conn.prepareStatement(
                    "SELECT started_at FROM trace_records ORDER BY started_at DESC OFFSET ? ROWS FETCH FIRST 1 ROWS ONLY")) {
                ps.setInt(1, maxTraces - 1);
                try (ResultSet rs = ps.executeQuery()) {
                    if (rs.next()) {
                        corte = rs.getTimestamp(1);
                    }
                }
            }
            if (corte == null) {
                return;
            }
            try (PreparedStatement del = conn.prepareStatement("DELETE FROM trace_records WHERE started_at < ?")) {
                del.setTimestamp(1, corte);
                del.executeUpdate();
            }
        }
    }

    private void garantirCarregado() {
        if (carregado || carregando) {
            return;
        }
        synchronized (cargaLock) {
            if (carregado) {
                return;
            }
            try {
                carregar();
            } catch (RuntimeException e) {
                // Uma tentativa só: sem a recarga, a tela começa vazia como antes — não pode falhar a cada consulta.
                log.warn("JdbcTraceStore: traces anteriores não recarregados do banco: {}", e.getMessage());
            } finally {
                carregado = true;
            }
        }
    }

    private void carregar() {
        List<TraceDetailDto> recentes = new ArrayList<>();
        try (Connection conn = dataSource.getConnection();
             PreparedStatement ps = conn.prepareStatement(
                     "SELECT payload FROM trace_records ORDER BY started_at DESC FETCH FIRST ? ROWS ONLY")) {
            ps.setInt(1, maxTraces);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    TraceDetailDto t = fromJson(rs.getString(1));
                    if (t != null) {
                        recentes.add(t);
                    }
                }
            }
        } catch (SQLException e) {
            throw new RuntimeException("Failed to load trace_records", e);
        }
        // Do mais antigo ao mais novo: a memória despeja o mais antigo primeiro.
        carregando = true;
        try {
            for (int i = recentes.size() - 1; i >= 0; i--) {
                super.record(recentes.get(i));
            }
        } finally {
            carregando = false;
        }
        log.info("JdbcTraceStore: {} traces recarregados do banco", recentes.size());
    }

    private String toJson(TraceDetailDto trace) {
        try {
            return mapper.writeValueAsString(trace);
        } catch (Exception e) {
            throw new IllegalStateException("Trace " + trace.traceId() + " não serializa", e);
        }
    }

    private TraceDetailDto fromJson(String json) {
        try {
            return mapper.readValue(json, TraceDetailDto.class);
        } catch (Exception e) {
            log.warn("Trace ilegível em trace_records, ignorado: {}", e.getMessage());
            return null;
        }
    }
}
