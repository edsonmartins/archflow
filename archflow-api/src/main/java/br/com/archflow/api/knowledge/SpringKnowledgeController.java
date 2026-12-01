package br.com.archflow.api.knowledge;

import br.com.archflow.api.audit.AuditTrail;
import br.com.archflow.api.config.TenantContext;
import br.com.archflow.observability.audit.AuditAction;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/knowledge-bases")
public class SpringKnowledgeController {
    private final KnowledgeService service;

    public SpringKnowledgeController(KnowledgeService service) {
        this.service = service;
    }

    private AuditTrail auditTrail = AuditTrail.noop();

    /** Trilha de auditoria (RCHFLW-237); opcional, no-op sem ela. */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setAuditTrail(AuditTrail auditTrail) {
        if (auditTrail != null) {
            this.auditTrail = auditTrail;
        }
    }

    @PostMapping
    public ResponseEntity<KnowledgeBase> create(@RequestBody CreateBaseRequest request) {
        KnowledgeBase base = service.createBase(TenantContext.currentTenantId(), request.workspaceId(), request.name());
        auditTrail.record(AuditAction.CREATE, "knowledge_base", base.id(), true, null,
                base.name() == null ? Map.of() : Map.of("name", base.name()));
        return ResponseEntity.status(201).body(base);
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
        if (result != null) {
            // Envio de documento para a base (RCHFLW-237): o recurso é a base; o arquivo vai no contexto.
            auditTrail.record(AuditAction.DATA_IMPORT, "knowledge_base", id, true, null,
                    Map.of("fileId", request.fileId()));
        }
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
