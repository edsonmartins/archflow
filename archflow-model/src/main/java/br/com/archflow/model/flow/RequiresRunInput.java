package br.com.archflow.model.flow;

import java.util.Map;

/**
 * Um passo que exige a entrada da execução: o nó Entrada ({@code input}) com {@code inputRequired: true}
 * (RCHFLW-246).
 *
 * <p>O interruptor "Rejeitar execução se a entrada estiver ausente" existia só no designer — nenhum leitor do
 * documento o lia, e a execução sem entrada seguia como qualquer outra. O motor recusa a execução antes do
 * primeiro passo quando algum passo do fluxo declara que precisa da entrada e ela não veio. A interface mora
 * no modelo porque o motor (archflow-core) não conhece o passo que a implementa (archflow-flow-runtime).</p>
 */
public interface RequiresRunInput {

    /** {@code true} quando a execução sem entrada deve ser recusada antes do primeiro passo. */
    boolean requiresRunInput();

    /** Como o nó aparece na recusa: {@code "Rótulo" (id)}, ou só o id quando o nó não tem rótulo. */
    String displayName();

    /**
     * A regra de "sem entrada": {@code null}, texto em branco, o texto {@code "{}"} e o objeto vazio.
     * É a mesma do {@code RunInputSeeding}, que transforma a entrada ausente ou o objeto vazio em {@code ""}.
     */
    static boolean isAbsent(Object input) {
        if (input == null) {
            return true;
        }
        if (input instanceof CharSequence texto) {
            String t = texto.toString().trim();
            return t.isEmpty() || "{}".equals(t);
        }
        if (input instanceof Map<?, ?> mapa) {
            return mapa.isEmpty();
        }
        return false;
    }
}
