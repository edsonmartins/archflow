package br.com.archflow.api.knowledge;

import br.com.archflow.api.config.TenantContext;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api/knowledge-bases")
public class SpringKnowledgeController {
    private final KnowledgeService service;

    public SpringKnowledgeController(KnowledgeService service) {
        this.service = service;
    }

    @PostMapping
    public ResponseEntity<KnowledgeBase> create(@RequestBody CreateBaseRequest request) {
        return ResponseEntity.status(201).body(service.createBase(
                TenantContext.currentTenantId(), request.workspaceId(), request.name()));
    }

    @GetMapping
    public List<KnowledgeBase> list() {
        return service.bases(TenantContext.currentTenantId());
    }

    @PostMapping("/{id}/documents")
    public ResponseEntity<KnowledgeService.IngestionSubmission> ingest(
            @PathVariable String id, @RequestBody IngestRequest request) {
        // Corpo sem fileId é erro de quem chama (400). Sem a checagem o id nulo chegava ao repositório:
        // o JDBC respondia 404 e o em memória estourava NPE (500) — o mesmo pedido, dois status (RCHFLW-193).
        if (request == null || request.fileId() == null || request.fileId().isBlank()) {
            throw new IllegalArgumentException("fileId is required");
        }
        var result = service.ingest(TenantContext.currentTenantId(), id, request.fileId());
        return result == null ? ResponseEntity.notFound().build()
                : ResponseEntity.accepted().body(result);
    }

    @GetMapping("/{id}/documents")
    public ResponseEntity<List<KnowledgeDocument>> documents(@PathVariable String id) {
        var result = service.documents(TenantContext.currentTenantId(), id);
        return result == null ? ResponseEntity.notFound().build() : ResponseEntity.ok(result);
    }

    @GetMapping("/documents/{id}/chunks")
    public ResponseEntity<List<DocumentChunk>> chunks(@PathVariable String id) {
        var result = service.chunks(TenantContext.currentTenantId(), id);
        return result == null ? ResponseEntity.notFound().build() : ResponseEntity.ok(result);
    }

    @PostMapping("/{id}/search")
    public ResponseEntity<List<KnowledgeVectorIndex.SearchHit>> search(
            @PathVariable String id, @RequestBody SearchRequest request) {
        var result = service.search(TenantContext.currentTenantId(), id, request.versionId(),
                request.query(),
                request.limit() == null ? 5 : request.limit(),
                request.minScore() == null ? 0.0 : request.minScore());
        return result == null ? ResponseEntity.notFound().build() : ResponseEntity.ok(result);
    }

    @GetMapping("/{id}/index/versions")
    public ResponseEntity<List<KnowledgeVectorIndex.IndexVersion>> indexVersions(
            @PathVariable String id) {
        var result = service.indexVersions(TenantContext.currentTenantId(), id);
        return result == null ? ResponseEntity.notFound().build() : ResponseEntity.ok(result);
    }

    @PutMapping("/{id}/index/active")
    public ResponseEntity<KnowledgeVectorIndex.IndexVersion> rollbackIndex(
            @PathVariable String id, @RequestBody ActivateIndexRequest request) {
        var result = service.rollbackIndex(
                TenantContext.currentTenantId(), id, request.versionId());
        return result == null ? ResponseEntity.notFound().build() : ResponseEntity.ok(result);
    }

    public record CreateBaseRequest(String name, String workspaceId) {}
    public record IngestRequest(String fileId) {}
    public record SearchRequest(String query, String versionId, Integer limit, Double minScore) {}
    public record ActivateIndexRequest(String versionId) {}

    /**
     * Tipo que a ingestão não lê: 415, com o {@code code} para a UI traduzir (RCHFLW-213) e a {@code message} em
     * inglês para clientes de API. Antes o arquivo entrava na fila e só falhava na indexação (RCHFLW-212).
     */
    @ExceptionHandler(UnsupportedDocumentTypeException.class)
    public ResponseEntity<java.util.Map<String, String>> unsupportedType(UnsupportedDocumentTypeException e) {
        java.util.Map<String, String> body = new java.util.LinkedHashMap<>();
        body.put("error", "Unsupported Media Type");
        body.put("code", UnsupportedDocumentTypeException.CODE);
        body.put("message", e.getMessage());
        body.put("contentType", String.valueOf(e.getContentType()));
        return ResponseEntity.status(org.springframework.http.HttpStatus.UNSUPPORTED_MEDIA_TYPE).body(body);
    }
}
