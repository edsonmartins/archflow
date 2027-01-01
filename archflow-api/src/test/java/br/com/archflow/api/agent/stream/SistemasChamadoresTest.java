package br.com.archflow.api.agent.stream;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("sistemas com chave própria na invocação em fluxo")
class SistemasChamadoresTest {

    private static final String COMUM = "comum-de-teste-".repeat(3);
    private static final String NOVA = "nova-de-teste-".repeat(3);
    private static final String ANTIGA = "antiga-de-teste-".repeat(3);
    private static final String OUTRA = "outra-de-teste-".repeat(3);

    private static SistemasChamadores ler(String texto) {
        return SistemasChamadores.doTexto(texto, COMUM);
    }

    @Test
    @DisplayName("durante a troca, a chave nova e a antiga são do mesmo sistema")
    void convivencia() {
        var sistemas = ler("fleet=" + NOVA + "|" + ANTIGA + "; outro = " + OUTRA);

        assertThat(sistemas.quem(NOVA)).contains("fleet");
        assertThat(sistemas.quem(ANTIGA)).contains("fleet");
        assertThat(sistemas.quem(OUTRA)).contains("outro");
    }

    @Test
    @DisplayName("revogar a chave de um sistema não afeta os outros")
    void revogacao() {
        var sistemas = ler("outro=" + OUTRA);

        assertThat(sistemas.quem(NOVA)).isEmpty();
        assertThat(sistemas.quem(OUTRA)).contains("outro");
    }

    @Test
    @DisplayName("entrada errada é ignorada, e as outras seguem")
    void entradaErrada() {
        for (String errada : new String[] {"fleet=curta", "Fleet=" + NOVA, NOVA, "fleet=", "fleet=" + NOVA + "|curta"}) {
            var sistemas = ler(errada + ";outro=" + OUTRA);
            assertThat(sistemas.quem(NOVA)).as(errada).isEmpty();
            assertThat(sistemas.quem(OUTRA)).as(errada).contains("outro");
        }
    }

    @Test
    @DisplayName("chave que não diz quem chamou não vale para nenhum: repetida, ou igual à invoke-key")
    void chaveAmbigua() {
        assertThat(ler("a=" + NOVA + ";b=" + NOVA).vazio()).isTrue();
        assertThat(ler("a=" + COMUM).vazio()).isTrue();
        assertThat(ler("a=" + NOVA + ";a=" + ANTIGA).vazio()).isTrue();
    }

    @Test
    @DisplayName("sem configuração, nenhum sistema")
    void vazio() {
        assertThat(ler(null).vazio()).isTrue();
        assertThat(ler("  ").quem("")).isEmpty();
    }
}
