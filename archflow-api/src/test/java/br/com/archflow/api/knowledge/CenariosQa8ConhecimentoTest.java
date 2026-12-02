package br.com.archflow.api.knowledge;

import br.com.archflow.api.config.GlobalExceptionHandler;
import br.com.archflow.api.jobs.InMemoryJobRepository;
import br.com.archflow.api.jobs.JobService;
import br.com.archflow.api.storage.FileStorageService;
import br.com.archflow.api.storage.InMemoryFileMetadataRepository;
import br.com.archflow.api.storage.LocalFileObjectStorage;
import br.com.archflow.api.storage.StoredFile;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.encryption.AccessPermission;
import org.apache.pdfbox.pdmodel.encryption.StandardProtectionPolicy;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.HttpStatus;
import org.springframework.web.multipart.MaxUploadSizeExceededException;

import java.io.ByteArrayOutputStream;
import java.nio.file.Path;
import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@DisplayName("Base de conhecimento — cenários da QA8 (RCHFLW-262)")
class CenariosQa8ConhecimentoTest {

    @TempDir
    Path directory;

    private KnowledgeService knowledge;

    @BeforeEach
    void monta() {
        var files = new FileStorageService(new LocalFileObjectStorage(directory),
                new InMemoryFileMetadataRepository(), 1024 * 1024);
        knowledge = new KnowledgeService(new InMemoryKnowledgeRepository(), files,
                new JobService(new InMemoryJobRepository()), new HashEmbeddingModel(16),
                new InMemoryKnowledgeVectorIndex());
    }

    @Test
    @DisplayName("KN-12: nome repetido (sem diferenciar maiúsculas) é 409; de outro tenant pode")
    void nomeRepetido() {
        knowledge.createBase("t-1", null, "Manuais");
        assertThatThrownBy(() -> knowledge.createBase("t-1", null, "  manuais "))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("already exists");
        assertThat(knowledge.createBase("t-2", null, "Manuais").name()).isEqualTo("Manuais");
    }

    @Test
    @DisplayName("KN-12: nome acima de 255 caracteres é 400, não 500 no banco")
    void nomeLongo() {
        assertThatThrownBy(() -> knowledge.createBase("t-1", null, "x".repeat(300)))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("at most 255");
    }

    @Test
    @DisplayName("KN-07: PDF com senha de abertura diz que é PDF protegido, não o genérico")
    void pdfComSenha() throws Exception {
        byte[] protegido;
        try (PDDocument doc = new PDDocument(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            doc.addPage(new PDPage());
            StandardProtectionPolicy politica = new StandardProtectionPolicy("dono", "abrir", new AccessPermission());
            politica.setEncryptionKeyLength(128);
            doc.protect(politica);
            doc.save(out);
            protegido = out.toByteArray();
        }
        StoredFile arquivo = new StoredFile("f-1", "t-1", null, "contrato.pdf", "application/pdf", protegido.length,
                "sha", "key", Instant.now());
        assertThatThrownBy(() -> new PdfDocumentExtractor(1000).extract(arquivo, protegido))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("Encrypted PDF documents are not supported");
    }

    @Test
    @DisplayName("KN-14: arquivo acima do limite é 413 com código, não a exceção do Tomcat")
    void arquivoGrande() {
        var resposta = new GlobalExceptionHandler().handleTooLarge(new MaxUploadSizeExceededException(27262976));
        assertThat(resposta.getStatusCode()).isEqualTo(HttpStatus.PAYLOAD_TOO_LARGE);
        assertThat(resposta.getBody()).containsEntry("code", "FILE_TOO_LARGE");
    }
}
