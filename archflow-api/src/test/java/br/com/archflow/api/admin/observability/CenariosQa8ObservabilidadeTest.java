package br.com.archflow.api.admin.observability;

import br.com.archflow.api.admin.observability.impl.InMemoryTraceStore;
import br.com.archflow.api.audit.AuditTrail;
import br.com.archflow.api.linktor.impl.LinktorConfigControllerImpl;
import br.com.archflow.observability.audit.AuditAction;
import br.com.archflow.observability.audit.AuditRepository;
import br.com.archflow.observability.audit.InMemoryAuditRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@DisplayName("Observabilidade, auditoria e Linktor — cenários da QA8 (RCHFLW-263)")
class CenariosQa8ObservabilidadeTest {

    @AfterEach
    void limpa() {
        RequestContextHolder.resetRequestAttributes();
    }

    @Test
    @DisplayName("OB-10: o evento de auditoria leva o IP do cliente (X-Forwarded-For) e o user-agent")
    void ipNaAuditoria() {
        var request = new MockHttpServletRequest("POST", "/api/auth/login");
        request.setRemoteAddr("10.0.0.5");
        request.addHeader("X-Forwarded-For", "203.0.113.7, 10.0.0.1");
        request.addHeader("User-Agent", "Mozilla/5.0");
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
        InMemoryAuditRepository repo = new InMemoryAuditRepository();

        new AuditTrail(() -> repo).record("u", "admin", AuditAction.LOGIN_SUCCESS, "auth", "admin", true, null, null);

        var evento = repo.query(AuditRepository.AuditQuery.builder().limit(10)).get(0);
        assertThat(evento.getIpAddress()).isEqualTo("203.0.113.7");
        assertThat(evento.getUserAgent()).isEqualTo("Mozilla/5.0");
    }

    @Test
    @DisplayName("OB-06: busca de traces ignora espaço nas pontas e acentos")
    void buscaDeTraces() {
        InMemoryTraceStore store = new InMemoryTraceStore();
        store.record(InMemoryTraceStore.trace("trace-1", "t", null, "wf-1", "exec-1", Instant.now(), 10, "OK", null,
                Map.of("flow.name", "Aprovação de crédito"), List.of()));
        assertThat(store.query("t", null, null, "aprovacao", null, null)).hasSize(1);
        assertThat(store.query("t", null, null, "APROVAÇÃO DE CRÉDITO ", null, null)).hasSize(1);
        assertThat(store.query("t", null, null, "zzz", null, null)).isEmpty();
    }

    @Test
    @DisplayName("OB-17/18: a URL base do Linktor é validada ao salvar")
    void urlDoLinktor() {
        assertThatThrownBy(() -> validar(true, "localhost:8081/api/v1")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> validar(true, "http://exemplo com espaço/api")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> validar(true, "http://h/" + "x".repeat(2100))).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> validar(true, "")).isInstanceOf(IllegalArgumentException.class);
        assertThatCode(() -> validar(true, "https://linktor.exemplo.com/api/v1")).doesNotThrowAnyException();
        assertThatCode(() -> validar(false, "")).doesNotThrowAnyException();
    }

    private static void validar(boolean ligada, String url) throws Exception {
        var m = LinktorConfigControllerImpl.class.getDeclaredMethod("validarUrlBase", boolean.class, String.class);
        m.setAccessible(true);
        try {
            m.invoke(null, ligada, url);
        } catch (java.lang.reflect.InvocationTargetException e) {
            throw (Exception) e.getCause();
        }
    }
}
