package br.com.archflow.api.knowledge;

/**
 * Arquivo de um tipo que nenhum extrator lê (ex.: {@code image/png}).
 *
 * <p>É um {@link IllegalArgumentException}, como antes, para o worker de ingestão continuar marcando o
 * documento como falho do mesmo jeito. Agora o envio também a lança, antes de enfileirar: a imagem era aceita e
 * só falhava depois, na indexação (RCHFLW-212). O {@link #CODE} vai na resposta para a UI traduzir
 * (RCHFLW-213).</p>
 */
public class UnsupportedDocumentTypeException extends IllegalArgumentException {

    public static final String CODE = "UNSUPPORTED_DOCUMENT_TYPE";

    private final String contentType;

    public UnsupportedDocumentTypeException(String contentType) {
        super("Unsupported document type: " + contentType);
        this.contentType = contentType;
    }

    public String getContentType() {
        return contentType;
    }
}
