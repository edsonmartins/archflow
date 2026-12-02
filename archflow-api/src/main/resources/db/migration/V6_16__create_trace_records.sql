-- Traces da observabilidade (RCHFLW-238).
--
-- O InMemoryTraceStore era só memória: reiniciar o servidor zerava a tela de Traces e a Visão geral (9 → 0)
-- enquanto Execuções, já durável, continuava com as 9. Aqui fica a mesma janela que a memória guarda (as N mais
-- recentes): o JdbcTraceStore grava cada trace (o da pausa é substituído pelo da retomada, mesmo trace_id) e, ao
-- subir, recarrega a janela. Não é armazenamento de longo prazo — é o que a tela mostrava antes do restart.
--
-- O trace inteiro (spans e atributos) vai em payload, como JSON; as colunas soltas são só para ordenar e podar.
-- Usado por br.com.archflow.api.admin.observability.impl.JdbcTraceStore. DDL portável (PostgreSQL e H2).
CREATE TABLE trace_records (
    trace_id     VARCHAR(64)  NOT NULL PRIMARY KEY,
    tenant_id    VARCHAR(128),
    execution_id VARCHAR(128),
    started_at   TIMESTAMP    NOT NULL,
    status       VARCHAR(32),
    payload      TEXT         NOT NULL
);

CREATE INDEX idx_trace_records_started_at ON trace_records (started_at);
