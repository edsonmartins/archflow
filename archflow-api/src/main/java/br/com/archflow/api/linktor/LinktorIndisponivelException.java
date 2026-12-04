package br.com.archflow.api.linktor;

/**
 * A integração com o Linktor não está pronta neste tenant: desligada, sem URL base ou com uma credencial que não
 * pode ser enviada.
 *
 * <p>Continua sendo uma {@link IllegalStateException} (quem já a tratava não muda). O {@link #codigo()} vai na
 * resposta do Inbox para a tela traduzir a situação — antes ela mostrava a frase em inglês e descobria o
 * "desligado" procurando "disabled" na mensagem (QA8).</p>
 */
public class LinktorIndisponivelException extends IllegalStateException {

    /** A integração está desligada no /admin/linktor. */
    public static final String DESLIGADO = "LINKTOR_DISABLED";
    /** Ligada, mas sem URL base. */
    public static final String SEM_URL = "LINKTOR_NOT_CONFIGURED";
    /**
     * A chave ou o token têm caractere que não cabe num cabeçalho HTTP: acima de U+00FF ("…", aspas tipográficas,
     * emoji) ou de controle (quebra de linha). Acento e espaço no meio não são este caso: a chave é enviada (o acento,
     * trocado por "?", porque o cliente HTTP do JDK escreve o cabeçalho em ASCII) e quem responde é o Linktor (revisão
     * QA10). O cliente HTTP recusava com "invalid header value: \"<o valor>\"", em inglês e repetindo o segredo na
     * tela (reteste QA10 do RCHFLW-255, passo 6). A frase desta exceção nunca traz o valor.
     */
    public static final String CREDENCIAL_INVALIDA = "LINKTOR_BAD_CREDENTIAL";

    private final String codigo;

    public LinktorIndisponivelException(String codigo, String message) {
        super(message);
        this.codigo = codigo;
    }

    /** {@link #DESLIGADO}, {@link #SEM_URL} ou {@link #CREDENCIAL_INVALIDA}. */
    public String codigo() {
        return codigo;
    }
}
