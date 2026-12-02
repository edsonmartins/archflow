package br.com.archflow.engine.execution;

import br.com.archflow.model.engine.DefaultExecutionContext;
import br.com.archflow.model.engine.ExecutionContext;
import br.com.archflow.model.flow.BranchCondition;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * QA8 ED-18: o caso "d'água" de um Switch nunca alcançava a própria aresta — a BranchCondition tirava o apóstrofo
 * e comparava com 'dágua'. Agora a condição derivada leva o ramo como está, entre aspas duplas, e o avaliador do
 * motor a decide.
 */
@DisplayName("Ramo com apóstrofo: a condição derivada casa com o caso declarado")
class RamoComApostrofoTest {

    private final ConditionEvaluator avaliador = new ConditionEvaluator();

    private static ExecutionContext saidaDoSwitch(String ramo) {
        ExecutionContext c = new DefaultExecutionContext("t", null, null, null);
        c.set("sw", Map.of("branch", ramo));
        return c;
    }

    @Test
    void casaComOCasoDeclarado() {
        String condicao = BranchCondition.of("sw", "switch", "d'água");
        assertThat(condicao).isEqualTo("${sw.branch} == \"d'água\"");
        assertThat(avaliador.evaluate(condicao, saidaDoSwitch("d'água"))).isTrue();
        assertThat(avaliador.evaluate(condicao, saidaDoSwitch("dágua"))).isFalse();
    }

    @Test
    void semApostrofoContinuaComAspasSimples() {
        assertThat(BranchCondition.of("sw", "switch", "troca")).isEqualTo("${sw.branch} == 'troca'");
        assertThat(BranchCondition.of("d", "decision", "AUTO")).isEqualTo("${d.route} == 'AUTO'");
    }
}
