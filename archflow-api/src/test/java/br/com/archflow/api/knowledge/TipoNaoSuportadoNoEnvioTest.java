package br.com.archflow.api.knowledge;

import br.com.archflow.api.config.GlobalExceptionHandler;
import br.com.archflow.api.config.TenantContext;
import br.com.archflow.api.jobs.InMemoryJobRepository;
import br.com.archflow.api.jobs.JobService;
import br.com.archflow.api.storage.FileStorageService;
import br.com.archflow.api.storage.InMemoryFileMetadataRepository;
import br.com.archflow.api.storage.LocalFileObjectStorage;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * RCHFLW-212/213: uma imagem enviada à base era aceita, entrava na fila e só falhava na indexação, com "Unsupported
 * document type: image/png" em inglês. Agora o envio recusa na hora (415, sem documento nem job) com um {@code code}
 * para a UI traduzir; o que a ingestão lê continua entrando.
 */
@DisplayName("Envio de tipo que a ingestão não lê: recusado antes da fila")
class TipoNaoSuportadoNoEnvioTest {

    @TempDir
    Path directory;

    private FileStorageService files;
    private KnowledgeService knowledge;
    private JobService jobs;
    private MockMvc mvc;
    private String baseId;

    @BeforeEach
    void monta() {
        files = new FileStorageService(new LocalFileObjectStorage(directory),
                new InMemoryFileMetadataRepository(), 1024 * 1024);
        jobs = new JobService(new InMemoryJobRepository());
        knowledge = new KnowledgeService(new InMemoryKnowledgeRepository(), files, jobs,
                new HashEmbeddingModel(16), new InMemoryKnowledgeVectorIndex());
        knowledge.useExtractors(new DocumentTextExtractorRegistry(List.of(
                new PlainTextDocumentExtractor(), new PdfDocumentExtractor(10), new DocxDocumentExtractor()), 1000));
        baseId = knowledge.createBase(TenantContext.DEFAULT_TENANT, null, "Políticas").id();
        mvc = MockMvcBuilders.standaloneSetup(new SpringKnowledgeController(knowledge))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    private MvcResult envia(String nome, String tipo) throws Exception {
        var arquivo = files.store(TenantContext.DEFAULT_TENANT, null, nome, tipo,
                "conteúdo".getBytes(StandardCharsets.UTF_8));
        return mvc.perform(post("/api/knowledge-bases/" + baseId + "/documents")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"fileId\":\"" + arquivo.id() + "\"}"))
                .andReturn();
    }

    @Test
    @DisplayName("PNG: 415 com code UNSUPPORTED_DOCUMENT_TYPE, e nada entra na base nem na fila")
    void imagemRecusadaNaHora() throws Exception {
        MvcResult r = envia("foto.png", "image/png");

        assertThat(r.getResponse().getStatus()).isEqualTo(415);
        assertThat(r.getResponse().getContentAsString())
                .contains("\"code\":\"UNSUPPORTED_DOCUMENT_TYPE\"")
                .contains("Unsupported document type: image/png");
        assertThat(knowledge.documents(TenantContext.DEFAULT_TENANT, baseId)).isEmpty();
    }

    @Test
    @DisplayName("texto continua entrando na fila")
    void textoEntra() throws Exception {
        MvcResult r = envia("politica.txt", "text/plain");

        assertThat(r.getResponse().getStatus()).isEqualTo(202);
        assertThat(knowledge.documents(TenantContext.DEFAULT_TENANT, baseId)).hasSize(1);
    }
}
