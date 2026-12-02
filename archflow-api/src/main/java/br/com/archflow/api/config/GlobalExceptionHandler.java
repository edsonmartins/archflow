package br.com.archflow.api.config;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

import java.util.Map;

/**
 * Centralised error mapping so every controller returns a clean JSON
 * envelope with the right status code when it throws a common
 * domain exception. Previously {@link IllegalArgumentException} and
 * {@link IllegalStateException} leaked as plain 500s, which made it
 * hard for the UI to distinguish "bad request" from "real crash".
 */
@RestControllerAdvice
public class GlobalExceptionHandler {

    @ExceptionHandler(IllegalArgumentException.class)
    public ResponseEntity<Map<String, Object>> handleBadRequest(IllegalArgumentException e) {
        return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                .body(Map.of("error", e.getMessage(), "status", 400));
    }

    /**
     * Arquivo acima do limite de upload (QA8 KN-14): o Tomcat recusava e a tela mostrava a exceção Java crua
     * ("org.apache.tomcat...SizeLimitExceededException ... 27262976"). 413 com a frase e o código para a UI traduzir.
     */
    @ExceptionHandler(org.springframework.web.multipart.MaxUploadSizeExceededException.class)
    public ResponseEntity<Map<String, Object>> handleTooLarge(
            org.springframework.web.multipart.MaxUploadSizeExceededException e) {
        return ResponseEntity.status(HttpStatus.PAYLOAD_TOO_LARGE)
                .body(Map.of("error", "File exceeds the upload size limit", "code", "FILE_TOO_LARGE", "status", 413));
    }

    @ExceptionHandler(IllegalStateException.class)
    public ResponseEntity<Map<String, Object>> handleConflict(IllegalStateException e) {
        return ResponseEntity.status(HttpStatus.CONFLICT)
                .body(Map.of("error", e.getMessage(), "status", 409));
    }
}
