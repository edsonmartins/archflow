package br.com.archflow.api.agent.stream;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Stream;

/**
 * Os sistemas que chamam a resposta em fluxo com chave própria, fora a {@code archflow.vendax.invoke-key}.
 *
 * <p>Cada um tem uma ou mais chaves — duas durante a troca, para a antiga e a nova conviverem —, e
 * retirar as dele não afeta os outros. As chamadas de um sistema daqui são <b>reservadas</b>: o
 * resultado só sai na conexão, sem webhook, e o conteúdo não fica em estado durável nem em log.</p>
 *
 * <p>Configuração em {@code archflow.invoke.systems}, no formato {@code nome=chave|outra;nome2=chave}.
 * Uma entrada errada é ignorada com erro no log, sem o valor da chave: o sistema dela recebe 401 e os
 * outros seguem. Derrubar a subida por isso tiraria do ar quem não tem nada a ver com o erro.</p>
 */
public final class SistemasChamadores {

    private static final Logger log = LoggerFactory.getLogger(SistemasChamadores.class);

    /** Chave curta se adivinha; a rota fica fora do filtro JWT. */
    static final int TAMANHO_MINIMO = 32;

    private static final Pattern NOME = Pattern.compile("[a-z0-9][a-z0-9-]{0,39}");

    public static final SistemasChamadores NENHUM = new SistemasChamadores(Map.of());

    private final Map<String, List<String>> chavesPorSistema;

    private SistemasChamadores(Map<String, List<String>> chavesPorSistema) {
        this.chavesPorSistema = chavesPorSistema;
    }

    /**
     * @param texto      {@code nome=chave|outra;nome2=chave}; vazio é nenhum sistema
     * @param chaveComum a {@code invoke-key}: repetida num sistema, ela não diria quem chamou
     */
    public static SistemasChamadores doTexto(String texto, String chaveComum) {
        if (texto == null || texto.isBlank()) {
            return NENHUM;
        }
        Map<String, List<String>> lidos = new LinkedHashMap<>();
        Set<String> nomesRepetidos = new HashSet<>();
        int posicao = 0;
        for (String entrada : texto.split(";")) {
            posicao++;
            if (entrada.isBlank()) {
                continue;
            }
            int igual = entrada.indexOf('=');
            String nome = igual < 0 ? "" : entrada.substring(0, igual).trim();
            if (!NOME.matcher(nome).matches()) {
                // Sem citar o texto: numa entrada malformada, ele pode ser a própria chave.
                log.error("archflow.invoke.systems: entrada {} ignorada (esperado nome=chave, nome em "
                        + "minúsculas, números e hífen)", posicao);
                continue;
            }
            List<String> chaves = Stream.of(entrada.substring(igual + 1).split("\\|"))
                    .map(String::trim).filter(c -> !c.isEmpty()).distinct().toList();
            if (chaves.isEmpty() || chaves.stream().anyMatch(c -> c.length() < TAMANHO_MINIMO)) {
                log.error("archflow.invoke.systems: sistema '{}' ignorado (cada chave precisa de {} "
                        + "caracteres ou mais)", nome, TAMANHO_MINIMO);
                continue;
            }
            if (lidos.putIfAbsent(nome, chaves) != null) {
                nomesRepetidos.add(nome);
            }
        }
        Map<String, Integer> donos = new HashMap<>();
        if (chaveComum != null && !chaveComum.isBlank()) {
            donos.merge(chaveComum.trim(), 1, Integer::sum);
        }
        lidos.values().forEach(chaves -> chaves.forEach(c -> donos.merge(c, 1, Integer::sum)));
        lidos.entrySet().removeIf(e -> {
            boolean ambiguo = nomesRepetidos.contains(e.getKey())
                    || e.getValue().stream().anyMatch(c -> donos.get(c) > 1);
            if (ambiguo) {
                log.error("archflow.invoke.systems: sistema '{}' ignorado (nome repetido, ou chave também "
                        + "usada por outro)", e.getKey());
            }
            return ambiguo;
        });
        if (!lidos.isEmpty()) {
            log.info("Sistemas com chave própria na invocação em fluxo: {}", lidos.keySet());
        }
        return lidos.isEmpty() ? NENHUM : new SistemasChamadores(lidos);
    }

    public boolean vazio() {
        return chavesPorSistema.isEmpty();
    }

    /** O sistema dono da chave. Compara com todas, para o tempo não dizer qual delas chegou perto. */
    public Optional<String> quem(String apresentada) {
        String dono = null;
        for (Map.Entry<String, List<String>> sistema : chavesPorSistema.entrySet()) {
            for (String chave : sistema.getValue()) {
                if (iguais(apresentada, chave)) {
                    dono = sistema.getKey();
                }
            }
        }
        return Optional.ofNullable(dono);
    }

    /** Em tempo constante: um equals comum vaza o prefixo correto pelo tempo de resposta. */
    static boolean iguais(String apresentada, String chave) {
        return apresentada != null && MessageDigest.isEqual(apresentada.getBytes(StandardCharsets.UTF_8),
                chave.getBytes(StandardCharsets.UTF_8));
    }
}
