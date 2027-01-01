package br.com.archflow.api.agent.stream;

import br.com.archflow.api.agent.vendax.VendaxInvoke;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/**
 * A segunda forma de invocar um fluxo: a resposta volta em {@code text/event-stream}, na mesma
 * conexão, à medida que o modelo escreve — e fechar a conexão cancela.
 *
 * <p>A autenticação é a do {@code POST /api/agents/invoke}, a chave {@code archflow.vendax.invoke-key},
 * ou a chave própria de um sistema ({@link SistemasChamadores}) — que só vale aqui, porque a rota
 * assíncrona responde por webhook e esses sistemas não têm um. Sem nenhuma configurada, recusa tudo
 * (503). A rota liga e desliga por {@code archflow.agent.stream.enabled} (padrão: ligada).</p>
 *
 * <p>O contrato dos eventos está em {@code docs/streaming-invoke.md}.</p>
 */
@RestController
@RequestMapping("/api/agents/invoke")
@ConditionalOnProperty(name = "archflow.agent.stream.enabled", havingValue = "true",
        matchIfMissing = true)
public class InvocacaoEmFluxoController {

    private final InvocacaoEmFluxo invocacao;
    private final SistemasChamadores sistemas;

    @Value("${archflow.vendax.invoke-key:}")
    private String chaveDeServico;

    @Autowired
    public InvocacaoEmFluxoController(InvocacaoEmFluxo invocacao, SistemasChamadores sistemas) {
        this.invocacao = invocacao;
        this.sistemas = sistemas;
    }

    /** Sem sistemas com chave própria. */
    public InvocacaoEmFluxoController(InvocacaoEmFluxo invocacao) {
        this(invocacao, SistemasChamadores.NENHUM);
    }

    @PostMapping("/stream")
    public ResponseEntity<?> invocar(
            @RequestBody VendaxInvoke invoke,
            @RequestHeader(value = "Authorization", required = false) String authorization) {
        Chamador chamador = autenticar(authorization);
        if (chamador.recusa() != null) {
            return chamador.recusa();
        }
        if (invoke == null || branco(invoke.tenantId()) || branco(invoke.agent())
                || (branco(invoke.conversationId()) && branco(invoke.idempotencyKey()))) {
            return json(HttpStatus.BAD_REQUEST, Map.of("error",
                    "invoke exige tenantId, agent e conversationId ou idempotencyKey"));
        }
        if (invoke.definicao() == null || !invoke.definicao().eFluxo()) {
            return json(HttpStatus.BAD_REQUEST, Map.of("error",
                    "a resposta em fluxo exige uma definição do tipo FLUXO"));
        }
        InvocacaoEmFluxo.Admissao admissao = chamador.sistema() == null
                ? invocacao.iniciar(invoke) : invocacao.iniciar(invoke, chamador.sistema());
        if (admissao instanceof InvocacaoEmFluxo.Admissao.Aceita aceita) {
            return ResponseEntity.ok()
                    .contentType(MediaType.TEXT_EVENT_STREAM)
                    .cacheControl(CacheControl.noCache())
                    // Proxy que segura resposta (nginx) só entrega os eventos se não a armazenar.
                    .header("X-Accel-Buffering", "no")
                    .body(aceita.emitter());
        }
        InvocacaoEmFluxo.Admissao.Recusa r = (InvocacaoEmFluxo.Admissao.Recusa) admissao;
        ResponseEntity.BodyBuilder resposta = ResponseEntity.status(r.status())
                .contentType(MediaType.APPLICATION_JSON);
        if (r.retryAfterSegundos() != null) {
            resposta.header(HttpHeaders.RETRY_AFTER, String.valueOf(r.retryAfterSegundos()));
        }
        return resposta.body(Map.of("error", r.motivo()));
    }

    /**
     * Cancela por chave — para quando há proxy que não propaga o fechamento da conexão. Vale também
     * para uma invocação assíncrona em andamento. <b>É por réplica</b>: uma chave que esteja noutra
     * réplica responde 404, sem erro; fechar a conexão continua sendo o caminho principal.
     */
    @PostMapping("/{idempotencyKey}/cancel")
    public ResponseEntity<?> cancelar(
            @PathVariable String idempotencyKey,
            @RequestHeader(value = "Authorization", required = false) String authorization) {
        Chamador chamador = autenticar(authorization);
        if (chamador.recusa() != null) {
            return chamador.recusa();
        }
        boolean cancelada = chamador.sistema() == null ? invocacao.cancelar(idempotencyKey)
                : invocacao.cancelar(idempotencyKey, chamador.sistema());
        return cancelada
                ? json(HttpStatus.ACCEPTED, Map.of("status", "cancelling"))
                : json(HttpStatus.NOT_FOUND, Map.of("error", "nenhuma execução em andamento"
                        + " com esta chave nesta instância"));
    }

    /**
     * O cancelamento de uma chave <b>com barra</b> ({@code pedido/123}), mandada sem codificar:
     * {@code POST /api/agents/invoke/pedido/123/cancel}.
     *
     * <p>Nenhuma das duas rotas recusa chave com barra na admissão, e o {@code /{idempotencyKey}/cancel}
     * só casa um segmento: a chave aceita no invoke não tinha como ser cancelada (RCHFLW-190). Codificada
     * ({@code %2F}) ela nem chega aqui — o Tomcat recusa a barra codificada com 400 antes do Spring, e
     * mudar isso é configuração do servidor inteiro, não desta rota. Mais específicas, {@code /stream} e
     * {@code /{idempotencyKey}/cancel} continuam respondendo; este método só recebe o que sobra.</p>
     */
    @PostMapping("/{*caminho}")
    public ResponseEntity<?> cancelarChaveComBarra(
            @PathVariable String caminho,
            @RequestHeader(value = "Authorization", required = false) String authorization) {
        String sufixo = "/cancel";
        if (caminho == null || !caminho.endsWith(sufixo) || caminho.length() <= sufixo.length() + 1) {
            return json(HttpStatus.NOT_FOUND, Map.of("error", "rota inexistente"));
        }
        return cancelar(caminho.substring(1, caminho.length() - sufixo.length()), authorization);
    }

    /** Quem chamou: {@code recusa} quando não entra; {@code sistema} nulo é o da {@code invoke-key}. */
    private record Chamador(String sistema, ResponseEntity<?> recusa) {
    }

    private Chamador autenticar(String authorization) {
        boolean semChaveComum = chaveDeServico == null || chaveDeServico.isBlank();
        if (semChaveComum && sistemas.vazio()) {
            return new Chamador(null, json(HttpStatus.SERVICE_UNAVAILABLE,
                    Map.of("error", "archflow.vendax.invoke-key não configurada")));
        }
        String apresentada = apresentada(authorization);
        if (!semChaveComum && SistemasChamadores.iguais(apresentada, chaveDeServico)) {
            return new Chamador(null, null);
        }
        return sistemas.quem(apresentada).map(sistema -> new Chamador(sistema, null))
                .orElseGet(() -> new Chamador(null, json(HttpStatus.UNAUTHORIZED,
                        Map.of("error", "chave de serviço inválida"))));
    }

    private static ResponseEntity<Map<String, String>> json(HttpStatus status,
                                                            Map<String, String> corpo) {
        return ResponseEntity.status(status).contentType(MediaType.APPLICATION_JSON).body(corpo);
    }

    private static boolean branco(String valor) {
        return valor == null || valor.isBlank();
    }

    private static String apresentada(String authorization) {
        if (authorization == null) {
            return "";
        }
        return authorization.regionMatches(true, 0, "Bearer ", 0, 7)
                ? authorization.substring(7).trim()
                : authorization.trim();
    }
}
