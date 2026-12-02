package br.com.archflow.api.linktor;

/**
 * A integração com o Linktor não está pronta neste tenant: desligada ou sem URL base.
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

    private final String codigo;

    public LinktorIndisponivelException(String codigo, String message) {
        super(message);
        this.codigo = codigo;
    }

    /** {@link #DESLIGADO} ou {@link #SEM_URL}. */
    public String codigo() {
        return codigo;
    }
}
