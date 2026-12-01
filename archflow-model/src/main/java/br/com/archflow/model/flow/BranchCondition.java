package br.com.archflow.model.flow;

import java.util.Locale;

/**
 * A condição que um <b>ramo</b> declarado numa aresta ({@code branch}) quer dizer.
 *
 * <p>Uma aresta pode, em vez de trazer a condição escrita à mão, declarar o ramo do nó de origem que
 * ela segue: {@code AUTO}/{@code REVIEW}/{@code ESCALATE} de um {@code decision}, {@code true}/
 * {@code false} de um {@code condition}, um caso de um {@code switch}. Qual variável cada tipo de nó
 * grava é regra do motor — e ela mora <b>aqui</b>, no modelo, porque o documento tem três leitores
 * (a factory do archflow-api, o transporte do archflow-standalone e a DSL) e dois deles precisam
 * convertê-la. Duas cópias da regra divergiriam em silêncio.</p>
 *
 * <p>Uma {@code condition} escrita à mão na mesma aresta <b>vence</b> o ramo: quem a escreveu sabia o
 * que queria.</p>
 */
public final class BranchCondition {

    private BranchCondition() {
    }

    /**
     * @param stepId o id do nó de origem
     * @param kind   o tipo do nó de origem — o {@code componentId}, ou o {@code type} quando o
     *               designer não grava um; maiúsculas não importam
     * @param branch o ramo declarado na aresta
     * @return a condição, ou {@code null} quando não há ramo ou o nó de origem não tem ramos
     */
    public static String of(String stepId, String kind, String branch) {
        if (branch == null || branch.isBlank() || kind == null) {
            return null;
        }
        String literal = literal(branch.trim());
        return switch (kind.trim().toLowerCase(Locale.ROOT)) {
            case "condition", "switch" -> "${" + stepId + ".branch} == " + literal;
            case "decision" -> "${" + stepId + ".route} == " + literal;
            default -> null;
        };
    }

    /**
     * O valor que a condição derivada compara com a saída do nó. Um ramo com apóstrofo ("d'água") vai entre aspas
     * duplas e é comparado como está (QA8 ED-18): antes o apóstrofo era retirado, e o caso declarado "d'água" nunca
     * casava com 'dágua' — a aresta nascia marcada como não declarada. Só um ramo com os dois tipos de aspas, que
     * nenhum literal comporta, perde os apóstrofos.
     */
    public static String comparedValue(String branch) {
        String ramo = branch == null ? "" : branch.trim();
        return ramo.indexOf('\'') >= 0 && ramo.indexOf('"') >= 0 ? ramo.replace("'", "") : ramo;
    }

    private static String literal(String ramo) {
        String valor = comparedValue(ramo);
        return valor.indexOf('\'') >= 0 ? "\"" + valor + "\"" : "'" + valor + "'";
    }
}
