package br.com.archflow.api.conversation;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;

import java.util.List;
import java.util.Map;

/**
 * A saída de um fluxo como a fala do assistente no chat.
 *
 * <p>Texto vai como veio. Um objeto com um texto só — {@code {"resposta": "..."}}, ou o texto numa chave que diz
 * isso ({@code text}, {@code answer}, {@code output}...) — vira esse texto: é o que o fluxo quis dizer, e o JSON em
 * volta era só o envelope. Qualquer outra saída vai como JSON indentado: é o que o fluxo devolveu, sem reinterpretar,
 * mas legível na bolha do chat (antes saía numa linha só).</p>
 */
final class FlowReplyText {

    /** Chaves que costumam carregar o texto da resposta, na ordem em que são procuradas. */
    private static final List<String> TEXT_KEYS =
            List.of("text", "answer", "response", "reply", "output", "content", "message", "result");

    private static final ObjectMapper JSON = new ObjectMapper().enable(SerializationFeature.INDENT_OUTPUT);

    private FlowReplyText() {
    }

    static String of(Object output) {
        if (output == null) {
            return null;
        }
        if (output instanceof CharSequence text) {
            return text.toString();
        }
        if (output instanceof Map<?, ?> map) {
            if (map.size() == 1 && map.values().iterator().next() instanceof CharSequence only) {
                return only.toString();
            }
            for (String key : TEXT_KEYS) {
                if (map.get(key) instanceof CharSequence text && !text.toString().isBlank()) {
                    return text.toString();
                }
            }
        }
        try {
            return JSON.writeValueAsString(output);
        } catch (Exception e) {
            return String.valueOf(output);
        }
    }
}
