package br.com.archflow.api.config;

import br.com.archflow.agent.queue.AgentInvocationQueue;
import br.com.archflow.agent.queue.InMemoryAgentInvocationQueue;
import br.com.archflow.agent.streaming.EventStreamRegistry;
import br.com.archflow.agent.streaming.RunningFlowsRegistry;
import br.com.archflow.api.admin.impl.GlobalConfigControllerImpl;
import br.com.archflow.api.admin.impl.TenantControllerImpl;
import br.com.archflow.api.admin.impl.WorkspaceControllerImpl;
import br.com.archflow.api.admin.observability.impl.InMemoryTraceStore;
import br.com.archflow.api.admin.observability.impl.ObservabilityControllerImpl;
import br.com.archflow.api.admin.observability.impl.ObservabilityService;
import br.com.archflow.api.agent.impl.AgentControllerImpl;
import br.com.archflow.api.catalog.CatalogController;
import br.com.archflow.api.catalog.impl.CatalogControllerImpl;
import br.com.archflow.api.apikey.impl.ApiKeyControllerImpl;
import br.com.archflow.api.approval.impl.ApprovalControllerImpl;
import br.com.archflow.api.approval.impl.ApprovalQueueService;
import br.com.archflow.api.auth.impl.AuthControllerImpl;
import br.com.archflow.api.conversation.impl.ConversationControllerImpl;
import br.com.archflow.api.events.impl.EventControllerImpl;
import br.com.archflow.api.events.ingest.impl.EventIngestControllerImpl;
import br.com.archflow.api.marketplace.impl.MarketplaceControllerImpl;
import br.com.archflow.api.realtime.DevRealtimeAdapter;
import br.com.archflow.api.realtime.SpringRealtimeController;
import br.com.archflow.api.template.impl.TemplateControllerImpl;
import br.com.archflow.api.workflow.WorkflowYamlBridge;
import br.com.archflow.api.workflow.impl.WorkflowConfigControllerImpl;
import br.com.archflow.conversation.ConversationManager;
import br.com.archflow.conversation.service.ConversationService;
import br.com.archflow.conversation.service.DefaultConversationService;
import br.com.archflow.marketplace.installer.ExtensionInstaller;
import br.com.archflow.marketplace.registry.ExtensionRegistry;
import br.com.archflow.observability.audit.AuditRepository;
import br.com.archflow.security.apikey.ApiKeyService;
import br.com.archflow.security.auth.AuthService;
import br.com.archflow.security.auth.InMemoryUserRepository;
import br.com.archflow.security.auth.UserRepository;
import br.com.archflow.security.jwt.JwtService;
import br.com.archflow.security.password.PasswordService;
import br.com.archflow.langchain4j.realtime.spi.RealtimeAdapter;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Central bean factory for archflow services and controller implementations.
 *
 * <p>All beans use {@link ConditionalOnMissingBean} so downstream users can
 * override any service (e.g., replace InMemoryUserRepository with JDBC).
 */
@Configuration
@org.springframework.context.annotation.Import(JdbcPersistenceConfiguration.class)
public class ArchflowBeanConfiguration {

    private static final org.slf4j.Logger log =
            org.slf4j.LoggerFactory.getLogger(ArchflowBeanConfiguration.class);

    /**
     * Propriedade que liga a persistência durável ({@link JdbcPersistenceConfiguration}).
     *
     * <p>Os defaults em memória que o {@code JdbcPersistenceConfiguration} também
     * define ({@code userRepository}, {@code apiKeyRepository}, {@code quartzScheduler})
     * recuam por esta propriedade, e não apenas por {@link ConditionalOnMissingBean}.
     *
     * <p>Motivo: {@code @ConditionalOnMissingBean} só recua se o outro bean <em>já
     * tiver sido registrado</em>. Como esta classe e a JDBC são ambas
     * component-scanned e esta vem primeiro na ordem de varredura, o bean em
     * memória era registrado antes e o da JDBC falhava com
     * {@code BeanDefinitionOverrideException} — o perfil {@code prod} não subia.
     * A condição por propriedade é determinística e não depende de ordem.
     * ({@code @ConditionalOnMissingBean} foi mantido para que integradores ainda
     * consigam sobrescrever os beans por conta própria.)
     */
    static final String JDBC_ENABLED = "archflow.persistence.jdbc.enabled";

    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.storage.ObjectStorage objectStorage(
            @Value("${archflow.storage.local.root:${java.io.tmpdir}/archflow-storage}") String root) {
        return new br.com.archflow.api.storage.LocalFileObjectStorage(
                java.nio.file.Path.of(root));
    }

    @Bean
    @ConditionalOnMissingBean
    @ConditionalOnProperty(name = JDBC_ENABLED, havingValue = "false", matchIfMissing = true)
    public br.com.archflow.api.storage.FileMetadataRepository fileMetadataRepository() {
        return new br.com.archflow.api.storage.InMemoryFileMetadataRepository();
    }

    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.storage.FileStorageService fileStorageService(
            br.com.archflow.api.storage.ObjectStorage storage,
            br.com.archflow.api.storage.FileMetadataRepository repository,
            @Value("${archflow.storage.max-file-size:26214400}") long maxFileSize) {
        return new br.com.archflow.api.storage.FileStorageService(
                storage, repository, maxFileSize);
    }

    @Bean
    @ConditionalOnMissingBean
    @ConditionalOnProperty(name = JDBC_ENABLED, havingValue = "false", matchIfMissing = true)
    public br.com.archflow.api.jobs.JobRepository jobRepository() {
        return new br.com.archflow.api.jobs.InMemoryJobRepository();
    }

    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.jobs.JobService jobService(
            br.com.archflow.api.jobs.JobRepository repository) {
        return new br.com.archflow.api.jobs.JobService(repository);
    }

    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.jobs.JobHandlerRegistry jobHandlerRegistry(
            java.util.List<br.com.archflow.api.jobs.JobHandler> handlers) {
        return new br.com.archflow.api.jobs.JobHandlerRegistry(handlers);
    }

    @Bean
    @ConditionalOnMissingBean
    @ConditionalOnProperty(name = JDBC_ENABLED, havingValue = "false", matchIfMissing = true)
    public br.com.archflow.api.knowledge.KnowledgeRepository knowledgeRepository() {
        return new br.com.archflow.api.knowledge.InMemoryKnowledgeRepository();
    }

    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.knowledge.KnowledgeService knowledgeService(
            br.com.archflow.api.knowledge.KnowledgeRepository repository,
            br.com.archflow.api.storage.FileStorageService files,
            br.com.archflow.api.jobs.JobService jobs,
            br.com.archflow.api.knowledge.KnowledgeEmbeddingModel embeddings,
            br.com.archflow.api.knowledge.KnowledgeVectorIndex vectorIndex,
            br.com.archflow.api.knowledge.DocumentTextExtractorRegistry extractors) {
        var service = new br.com.archflow.api.knowledge.KnowledgeService(
                repository, files, jobs, embeddings, vectorIndex);
        // O envio recusa na hora o tipo que a ingestão não lê (RCHFLW-212).
        service.useExtractors(extractors);
        return service;
    }

    @Bean
    @ConditionalOnMissingBean
    @ConditionalOnProperty(name = "archflow.knowledge.embedding.provider",
            havingValue = "hash", matchIfMissing = true)
    public br.com.archflow.api.knowledge.KnowledgeEmbeddingModel knowledgeEmbeddingModel() {
        return new br.com.archflow.api.knowledge.HashEmbeddingModel(128);
    }

    @Bean
    @ConditionalOnMissingBean
    @ConditionalOnProperty(name = "archflow.knowledge.embedding.provider", havingValue = "openai")
    public br.com.archflow.api.knowledge.KnowledgeEmbeddingModel openAiKnowledgeEmbeddingModel(
            @Value("${archflow.knowledge.embedding.openai.api-key:${OPENAI_API_KEY:}}")
            String apiKey,
            @Value("${archflow.knowledge.embedding.openai.model:text-embedding-3-small}")
            String model,
            @Value("${archflow.knowledge.embedding.openai.base-url:}") String baseUrl,
            @Value("${archflow.knowledge.embedding.openai.timeout:PT30S}")
            java.time.Duration timeout,
            @Value("${archflow.knowledge.embedding.openai.max-retries:3}") int maxRetries) {
        if (apiKey == null || apiKey.isBlank()) {
            throw new IllegalStateException(
                    "OpenAI embedding provider requires "
                            + "archflow.knowledge.embedding.openai.api-key or OPENAI_API_KEY");
        }
        if (model == null || model.isBlank()) {
            throw new IllegalStateException("OpenAI embedding model cannot be blank");
        }
        if (timeout == null || timeout.isZero() || timeout.isNegative()) {
            throw new IllegalStateException("OpenAI embedding timeout must be positive");
        }
        if (maxRetries < 0 || maxRetries > 10) {
            throw new IllegalStateException(
                    "OpenAI embedding max-retries must be between 0 and 10");
        }
        var builder = dev.langchain4j.model.openai.OpenAiEmbeddingModel.builder()
                .apiKey(apiKey)
                .modelName(model)
                .dimensions(128)
                .timeout(timeout)
                .maxRetries(maxRetries);
        if (baseUrl != null && !baseUrl.isBlank()) builder.baseUrl(baseUrl);
        return new br.com.archflow.api.knowledge.LangChainKnowledgeEmbeddingModel(
                builder.build(), 128);
    }

    @Bean
    @ConditionalOnMissingBean
    @ConditionalOnProperty(name = JDBC_ENABLED, havingValue = "false", matchIfMissing = true)
    public br.com.archflow.api.knowledge.KnowledgeVectorIndex knowledgeVectorIndex() {
        return new br.com.archflow.api.knowledge.InMemoryKnowledgeVectorIndex();
    }

    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.knowledge.DocumentTextExtractorRegistry
            documentTextExtractorRegistry(
            @Value("${archflow.knowledge.extraction.max-characters:5000000}")
            int maxCharacters,
            @Value("${archflow.knowledge.extraction.pdf.max-pages:1000}") int maxPdfPages) {
        return new br.com.archflow.api.knowledge.DocumentTextExtractorRegistry(
                java.util.List.of(
                        new br.com.archflow.api.knowledge.PlainTextDocumentExtractor(),
                        new br.com.archflow.api.knowledge.PdfDocumentExtractor(maxPdfPages),
                        new br.com.archflow.api.knowledge.DocxDocumentExtractor()),
                maxCharacters);
    }

    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.knowledge.DocumentIngestionHandler documentIngestionHandler(
            br.com.archflow.api.knowledge.KnowledgeRepository repository,
            br.com.archflow.api.storage.FileStorageService files,
            br.com.archflow.api.knowledge.KnowledgeEmbeddingModel embeddings,
            br.com.archflow.api.knowledge.KnowledgeVectorIndex vectorIndex,
            br.com.archflow.api.knowledge.DocumentTextExtractorRegistry extractors,
            @Value("${archflow.knowledge.chunk-size:1200}") int chunkSize,
            @Value("${archflow.knowledge.chunk-overlap:200}") int overlap) {
        return new br.com.archflow.api.knowledge.DocumentIngestionHandler(
                repository, files, new br.com.archflow.api.knowledge.RecursiveTextChunker(),
                chunkSize, overlap, embeddings, vectorIndex, extractors);
    }

    @Bean(destroyMethod = "close")
    @ConditionalOnMissingBean
    @ConditionalOnProperty(name = "archflow.jobs.worker.enabled", havingValue = "true")
    public br.com.archflow.api.jobs.JobWorkerLoop jobWorkerLoop(
            br.com.archflow.api.jobs.JobService service,
            br.com.archflow.api.jobs.JobHandlerRegistry registry,
            @Value("${archflow.jobs.worker.id:${HOSTNAME:local}}") String workerId,
            @Value("${archflow.jobs.worker.lease:PT30S}") java.time.Duration lease,
            @Value("${archflow.jobs.worker.poll-interval:PT1S}") java.time.Duration pollInterval) {
        var worker = new br.com.archflow.api.jobs.JobWorker(
                workerId, service, registry, lease);
        return new br.com.archflow.api.jobs.JobWorkerLoop(worker, pollInterval);
    }

    /**
     * Falha o startup fora de dev/test quando stores em memória estão ativos
     * (perda de dados no restart). Escape hatch: archflow.allow-in-memory=true.
     */
    @Bean
    public ProductionReadinessGuard productionReadinessGuard(
            org.springframework.core.env.Environment environment,
            org.springframework.beans.factory.ListableBeanFactory beanFactory) {
        return new ProductionReadinessGuard(environment, beanFactory);
    }

    // =========================================================================
    // Security / Auth
    // =========================================================================

    @Bean
    @ConditionalOnMissingBean
    public PasswordService passwordService() {
        return new PasswordService();
    }

    @Bean
    @ConditionalOnMissingBean
    public JwtService jwtService(
            @Value("${archflow.security.jwt.secret:change-me-in-production-this-must-be-very-long}") String secret,
            @Value("${archflow.security.jwt.access-token-expiration-seconds:900}") long accessTokenTtlSeconds) {
        // A mesma propriedade que o authControllerImpl informa como expiresIn. Antes o bean usava o
        // construtor sem validade e o token expirava sempre em 900 s: com ARCHFLOW_JWT_TTL=3600 o login
        // dizia expiresIn 3600 e o token morria em 15 min (RCHFLW-192).
        return new JwtService(secret, accessTokenTtlSeconds * 1000L, JwtService.DEFAULT_REFRESH_TOKEN_EXPIRATION);
    }

    /**
     * Default in-memory user repository seeded with a bootstrap admin.
     *
     * <p>The admin password is resolved from {@code archflow.security.admin-password}
     * (or the {@code ARCHFLOW_ADMIN_PASSWORD} environment variable). When absent:
     * under the {@code dev}/{@code test} profiles a fixed development password is
     * used; otherwise a random password is generated and logged once at WARN so
     * the deployment is never reachable with a publicly known credential.
     */
    @Bean
    @ConditionalOnMissingBean
    @ConditionalOnProperty(name = JDBC_ENABLED, havingValue = "false", matchIfMissing = true)
    public UserRepository userRepository(
            PasswordService passwordService,
            org.springframework.core.env.Environment environment,
            @Value("${archflow.security.admin-password:${ARCHFLOW_ADMIN_PASSWORD:}}") String adminPassword) {
        String resolved = AdminBootstrap.resolvePassword(environment, adminPassword, log);
        return new InMemoryUserRepository(passwordService.hash(resolved));
    }

    /**
     * Revogação de tokens e sessões (logout, refresh token consumido) em memória — vale só nesta
     * réplica e some no restart. Com {@code archflow.persistence.jdbc.enabled=true} o
     * {@code JdbcPersistenceConfiguration} põe o {@code JdbcTokenBlacklist}, compartilhado entre
     * réplicas.
     */
    @Bean
    @ConditionalOnMissingBean
    @ConditionalOnProperty(name = JDBC_ENABLED, havingValue = "false", matchIfMissing = true)
    public br.com.archflow.security.auth.TokenBlacklist tokenBlacklist() {
        return new br.com.archflow.security.auth.InMemoryTokenBlacklist();
    }

    @Bean
    @ConditionalOnMissingBean
    public AuthService authService(JwtService jwtService, PasswordService passwordService,
                                   UserRepository userRepository,
                                   br.com.archflow.security.auth.TokenBlacklist tokenBlacklist) {
        return new AuthService(jwtService, passwordService, userRepository, tokenBlacklist);
    }

    /**
     * Os usuários do workspace sobre o mesmo repositório do login (RCHFLW-85). O convite vale
     * {@code archflow.security.invitation.ttl} até ser aceito.
     */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.security.auth.WorkspaceUserService workspaceUserService(
            UserRepository userRepository, PasswordService passwordService,
            @Value("${archflow.security.invitation.ttl:PT72H}") java.time.Duration invitationTtl) {
        return new br.com.archflow.security.auth.WorkspaceUserService(userRepository, passwordService, invitationTtl);
    }

    /**
     * Default in-memory API key repository — bean próprio (não mais embutido
     * no apiKeyService) para que deployments possam sobrescrevê-lo com uma
     * implementação durável e o ProductionReadinessGuard consiga detectá-lo.
     */
    @Bean
    @ConditionalOnMissingBean
    @ConditionalOnProperty(name = JDBC_ENABLED, havingValue = "false", matchIfMissing = true)
    public ApiKeyService.ApiKeyRepository apiKeyRepository() {
        return new InMemoryApiKeyRepository();
    }

    @Bean
    @ConditionalOnMissingBean
    public ApiKeyService apiKeyService(ApiKeyService.ApiKeyRepository apiKeyRepository,
                                       UserRepository userRepository) {
        return new ApiKeyService(apiKeyRepository, userRepository);
    }

    // =========================================================================
    // Infrastructure services
    // =========================================================================

    @Bean
    @ConditionalOnMissingBean
    public EventStreamRegistry eventStreamRegistry() {
        return new EventStreamRegistry(60_000, 300_000);
    }

    @Bean
    @ConditionalOnMissingBean
    public RunningFlowsRegistry runningFlowsRegistry() {
        return new RunningFlowsRegistry();
    }

    /** Com JDBC ligado, o durável de {@code JdbcPersistenceConfiguration} toma o lugar (RCHFLW-238). */
    @Bean
    @ConditionalOnMissingBean
    @ConditionalOnProperty(name = JDBC_ENABLED, havingValue = "false", matchIfMissing = true)
    public InMemoryTraceStore inMemoryTraceStore() {
        return new InMemoryTraceStore();
    }

    /**
     * Escritor do {@link InMemoryTraceStore}. É passado ao engine em
     * {@link #flowEngine} — sem esta ligação o store nunca recebe um trace e
     * toda a tela de observabilidade do admin fica vazia.
     */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.admin.observability.impl.TraceStoreRecorder traceStoreRecorder(
            InMemoryTraceStore traceStore,
            org.springframework.beans.factory.ObjectProvider<br.com.archflow.api.web.workflow.WorkflowRuntimeStore>
                    runtimeStore) {
        // O registro da execução dá ao trace o id e o nome do fluxo (o motor só vê o id da execução).
        // Resolvido na hora: o recorder vai para o motor, e o store não precisa existir antes dele.
        return new br.com.archflow.api.admin.observability.impl.TraceStoreRecorder(traceStore,
                (tenantId, executionId) -> {
                    var store = runtimeStore.getIfAvailable();
                    return store == null ? null : store.getExecution(tenantId, executionId);
                });
    }

    /**
     * Coletor compartilhado entre o engine (que grava) e o
     * {@link ObservabilityService} (que lê). Antes cada lado tinha o seu:
     * o engine criava um interno na factory e o serviço recebia {@code null},
     * então nenhuma métrica de fluxo chegava à API.
     */
    @Bean(destroyMethod = "close")
    @ConditionalOnMissingBean
    public br.com.archflow.agent.metrics.MetricsCollector metricsCollector() {
        return new br.com.archflow.agent.metrics.MetricsCollector(
                br.com.archflow.agent.config.AgentConfig.builder().build());
    }

    @Bean
    @ConditionalOnMissingBean
    public ObservabilityService observabilityService(
            br.com.archflow.agent.metrics.MetricsCollector metricsCollector,
            InMemoryTraceStore traceStore,
            EventStreamRegistry eventStreamRegistry,
            RunningFlowsRegistry runningFlowsRegistry,
            org.springframework.beans.factory.ObjectProvider<AuditRepository> auditRepository,
            br.com.archflow.engine.api.FlowEngine flowEngine,
            org.springframework.beans.factory.ObjectProvider<
                    br.com.archflow.api.admin.observability.impl.TraceStoreRecorder> traceRecorders) {
        // AuditRepository é opcional: presente quando archflow.persistence.jdbc.enabled=true
        // (JdbcAuditRepository) — aí as consultas de auditoria da observabilidade passam a
        // ler do banco em vez de ficarem vazias. ObjectProvider evita exigir o bean.
        // O FlowEngine é o que faz o "Parar" do Running parar de fato (RCHFLW-72).
        ObservabilityService service = new ObservabilityService(metricsCollector, traceStore,
                auditRepository.getIfAvailable(), eventStreamRegistry, runningFlowsRegistry, flowEngine);
        // O "Parar" do Running entra no trace como cancelado, não como erro (RCHFLW-210).
        traceRecorders.ifAvailable(service::setTraces);
        return service;
    }

    // =========================================================================
    // Controller implementations — Auth
    // =========================================================================

    @Bean
    public AuthControllerImpl authControllerImpl(
            AuthService authService,
            @Value("${archflow.security.jwt.access-token-expiration-seconds:900}") long ttl) {
        return new AuthControllerImpl(authService, ttl);
    }

    // =========================================================================
    // Controller implementations — Admin (self-contained, no deps)
    // =========================================================================

    /**
     * Catálogo de modelos da plataforma (RCHFLW-79): {@code ARCHFLOW_LLM_MODELS}
     * ({@code archflow.llm.models}, ids do {@code archflow.llm.provider} separados por vírgula) ou, sem
     * ela, a lista do código. O superadmin liga/desliga por cima; o seletor dos nós lista o que está
     * ligado, recortado pelos permitidos do tenant.
     */
    @Bean
    @ConditionalOnMissingBean
    public GlobalConfigControllerImpl globalConfigControllerImpl(
            @Value("${archflow.llm.provider:openai}") String platformProvider,
            @Value("${archflow.llm.models:}") String platformModels,
            @Value("${archflow.llm.model:gpt-4o-mini}") String platformModel) {
        GlobalConfigControllerImpl controller = new GlobalConfigControllerImpl(platformProvider, platformModels);
        controller.setPlatformDefaultModel(platformModel);
        return controller;
    }

    @Bean
    @ConditionalOnMissingBean
    public TenantControllerImpl tenantControllerImpl(
            @Value("${archflow.admin.seedDemoData:false}") boolean seedDemoData,
            @Value("${archflow.admin.impersonation.enabled:false}") boolean impersonationEnabled) {
        // Default false so production never returns the fixture tenant in
        // listTenants(). Dev profile (application-dev.yml) overrides to
        // true so the local UI has something to render.
        TenantControllerImpl controller = new TenantControllerImpl(seedDemoData);
        // A mesma property e o mesmo padrão do ImpersonationFilter (RCHFLW-198).
        controller.setImpersonationEnabled(impersonationEnabled);
        return controller;
    }

    /**
     * O workspace com dados reais (RCHFLW-85/75): usuários do login, chaves do {@code ApiKeyService},
     * uso medido e plano/limites do cadastro do tenant. Não há mais dado de demonstração aqui — o
     * {@code archflow.admin.seedDemoData} não semeia usuários nem chaves.
     */
    @Bean
    @ConditionalOnMissingBean
    public WorkspaceControllerImpl workspaceControllerImpl(
            @Value("${archflow.admin.tenantFallback:}") String tenantFallback,
            br.com.archflow.security.auth.WorkspaceUserService workspaceUserService,
            br.com.archflow.api.web.workflow.WorkflowRuntimeStore runtimeStore,
            br.com.archflow.api.usage.RegistroDeUso registroDeUso,
            ApiKeyService apiKeyService,
            TenantControllerImpl tenantControllerImpl) {
        // The fallback is intentionally empty by default so production
        // deployments fail loud when the X-Tenant-Id header / security
        // filter is not wired. Dev profiles should set it.
        String fallback = (tenantFallback == null || tenantFallback.isBlank()) ? null : tenantFallback;
        return new WorkspaceControllerImpl(fallback, workspaceUserService, runtimeStore, registroDeUso,
                apiKeyService, tenantControllerImpl);
    }

    /**
     * O uso que a lista de tenants e o relatório de uso mostram é o medido (RCHFLW-75): execuções de
     * hoje e workflows do runtime store, tokens do {@code RegistroDeUso}, usuários do login. Antes, a
     * lista mostrava o número de demonstração do seed ou zeros que nada atualizava, e o relatório
     * devolvia sempre uma lista vazia.
     */
    @Bean
    public org.springframework.beans.factory.SmartInitializingSingleton usoMedidoNasTelasDeAdmin(
            TenantControllerImpl tenantControllerImpl,
            GlobalConfigControllerImpl globalConfigControllerImpl,
            br.com.archflow.api.usage.RegistroDeUso registroDeUso,
            br.com.archflow.api.web.workflow.WorkflowRuntimeStore runtimeStore,
            br.com.archflow.security.auth.WorkspaceUserService workspaceUserService) {
        java.time.Clock relogio = java.time.Clock.systemDefaultZone();
        return () -> {
            tenantControllerImpl.setUsoMedido(tenantId -> new br.com.archflow.api.admin.dto.TenantDto.TenantUsageDto(
                    WorkspaceControllerImpl.executionsToday(runtimeStore, tenantId, relogio),
                    registroDeUso.doTenantNoMes(tenantId, registroDeUso.mesAtual()).tokens(),
                    runtimeStore.workflows(tenantId).size(),
                    workspaceUserService.listUsers(tenantId).size()));
            globalConfigControllerImpl.setUso(registroDeUso, tenantControllerImpl::findTenant);
            // Os padrões de plano do /admin/global valem na criação de tenant (RCHFLW-178).
            tenantControllerImpl.setPlanDefaults(globalConfigControllerImpl::planDefaults);
        };
    }

    @Bean
    @ConditionalOnMissingBean
    public ObservabilityControllerImpl observabilityControllerImpl(ObservabilityService service) {
        return new ObservabilityControllerImpl(service);
    }

    // =========================================================================
    // Controller implementations — Realtime
    // =========================================================================

    /**
     * The mock {@link DevRealtimeAdapter} is wired only when the explicit
     * {@code archflow.realtime.adapter=dev} property is set, OR when the
     * active profile list contains the token {@code dev} exactly
     * (matches regex {@code \bdev\b} against the comma-separated list).
     *
     * <p>We avoid substring matching ({@code contains('dev')}) because it
     * silently activates the mock for {@code devops}, {@code development},
     * or any profile name that happens to contain {@code dev}. Better to
     * fail to start than to serve mocked realtime responses in production.
     */
    @Bean
    @ConditionalOnMissingBean(RealtimeAdapter.class)
    @org.springframework.boot.autoconfigure.condition.ConditionalOnExpression(
            "'${archflow.realtime.adapter:}' == 'dev' "
                    + "or ',${spring.profiles.active:},'.contains(',dev,')")
    public RealtimeAdapter devRealtimeAdapter() {
        return new DevRealtimeAdapter();
    }

    @Bean
    @ConditionalOnMissingBean
    @ConditionalOnBean(RealtimeAdapter.class)
    public SpringRealtimeController springRealtimeController(RealtimeAdapter realtimeAdapter) {
        return new SpringRealtimeController(realtimeAdapter);
    }

    // =========================================================================
    // Controller implementations — API Key
    // =========================================================================

    @Bean
    @ConditionalOnMissingBean
    public ApiKeyControllerImpl apiKeyControllerImpl(ApiKeyService apiKeyService) {
        return new ApiKeyControllerImpl(apiKeyService);
    }

    // =========================================================================
    // Controller implementations — Approval (HITL)
    // =========================================================================

    /**
     * A fila de aprovações lê o estado durável dos fluxos e decide pelo motor.
     * Antes recebia um {@code ApprovalRegistry} em memória recém-criado cujo
     * {@code register()} não tinha produtor algum: a fila nunca saía de vazia e
     * não sobreviveria a restart, enquanto o gate durável do engine ficava
     * inalcançável do lado de fora.
     */
    @Bean
    @ConditionalOnMissingBean
    public ApprovalQueueService approvalQueueService(
            br.com.archflow.engine.core.StateManager stateManager,
            br.com.archflow.engine.api.FlowEngine flowEngine,
            @Value("${archflow.approval.timeout:PT24H}") java.time.Duration approvalTimeout,
            org.springframework.beans.factory.ObjectProvider<
                    br.com.archflow.api.agent.mcp.RetomadaDoLaco> retomadaDoLaco,
            org.springframework.beans.factory.ObjectProvider<
                    br.com.archflow.api.web.workflow.WorkflowRuntimeStore> executionRecords,
            org.springframework.beans.factory.ObjectProvider<
                    br.com.archflow.api.admin.observability.impl.TraceStoreRecorder> traceRecorders) {
        // Os dois gates humanos — o nó de fluxo e o do laço de agente — numa fila só. O
        // ObjectProvider mantém a resolução tardia: a retomada depende do host de MCP, cujo grafo
        // passa pelo catálogo de componentes.
        // O registro de execuções vai junto porque a decisão chega por aqui: sem ele, aprovar,
        // recusar ou expirar deixava a execução PAUSED para sempre (RCHFLW-40).
        ApprovalQueueService queue = new ApprovalQueueService(stateManager, flowEngine, approvalTimeout,
                java.time.Clock.systemUTC(), retomadaDoLaco.getIfAvailable(),
                executionRecords.getIfAvailable());
        // Recusa e prazo encerram a execução sem travessia: é daqui que o trace PAUSED é fechado.
        traceRecorders.ifAvailable(queue::setTraces);
        return queue;
    }

    /**
     * Quem traz de volta um laço de agente suspenso por decisão humana.
     *
     * <p>Sem este bean, {@code McpAgentRunner.resume} continua sem chamador e todo laço suspenso
     * fica órfão — foi assim até 18/09/2026.</p>
     */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.agent.mcp.RetomadaDoLaco retomadaDoLaco(
            br.com.archflow.api.agent.mcp.McpAgentStateStore mcpAgentStateStore,
            br.com.archflow.api.agent.mcp.McpAgentHost mcpAgentHost,
            java.util.List<br.com.archflow.api.agent.mcp.RetomadaDoLaco.OuvinteDaRetomada> ouvintes) {
        return new br.com.archflow.api.agent.mcp.RetomadaDoLaco(
                mcpAgentStateStore, mcpAgentHost, ouvintes);
    }

    /**
     * Aplica o prazo das aprovações pendentes.
     *
     * <p>Antes nada expirava {@code AWAITING_APPROVAL}: uma remediação proposta
     * ficava pendurada para sempre, segurando estado e poluindo uma fila que
     * nunca esvaziava. O prazo default é generoso (24h) e a decisão de timeout é
     * sempre REJECTED — "ninguém olhou" não pode virar "pode executar".
     * {@code archflow.approval.timeout=PT0S} desliga só o prazo global: um nó de
     * aprovação com prazo próprio ({@code approvalTimeoutMinutes}) ainda vence,
     * e também como REJECTED.
     */
    // Depois das migrações (RCHFLW-216): o start() já lê flow_states (o próximo vencimento). O Boot só ordena
    // depois do Flyway os beans que reconhece como dependentes do banco (JdbcTemplate, JPA); o repositório de
    // estados usa o DataSource direto, e num banco vazio a primeira leitura saía antes do schema existir — o
    // único ERROR da primeira subida ("relation flow_states does not exist").
    @org.springframework.boot.sql.init.dependency.DependsOnDatabaseInitialization
    @Bean(initMethod = "start", destroyMethod = "close")
    @ConditionalOnMissingBean
    public br.com.archflow.api.approval.impl.ApprovalTimeoutSweeper approvalTimeoutSweeper(
            ApprovalQueueService approvalQueueService,
            @Value("${archflow.approval.sweep-interval:PT5M}") java.time.Duration sweepInterval,
            org.springframework.beans.factory.ObjectProvider<
                    br.com.archflow.api.approval.impl.ApprovalRequestedSignal> approvalRequestedSignal) {
        // Com o aviso, o pedido aberto depois do agendamento vence no prazo dele, não no próximo
        // intervalo (RCHFLW-126).
        return new br.com.archflow.api.approval.impl.ApprovalTimeoutSweeper(
                approvalQueueService, sweepInterval, approvalRequestedSignal.getIfAvailable());
    }

    /**
     * Avisa o sweeper de que um portão abriu pedido. Bean próprio, sem dependências, porque o motor
     * fotografa os ouvintes ao nascer e o sweeper nasce depois dele.
     */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.approval.impl.ApprovalRequestedSignal approvalRequestedSignal() {
        return new br.com.archflow.api.approval.impl.ApprovalRequestedSignal();
    }

    @Bean
    @ConditionalOnMissingBean
    public ApprovalControllerImpl approvalControllerImpl(ApprovalQueueService approvalQueueService) {
        return new ApprovalControllerImpl(approvalQueueService);
    }

    // =========================================================================
    // Controller implementations — Conversation
    // =========================================================================

    @Bean
    @ConditionalOnMissingBean
    public ConversationControllerImpl conversationControllerImpl(
            ConversationService conversationService,
            br.com.archflow.conversation.form.FormRegistry formRegistry) {
        return new ConversationControllerImpl(conversationService, formRegistry);
    }

    /**
     * Formulários que o {@code formId} de uma suspensão resolve (RCHFLW-67): os de
     * {@code FormData.Templates} que não pedem segredo (ver {@code InMemoryFormRegistry.withTemplates}).
     * Não há cadastro pela API ou pela tela — outro conjunto entra por um bean próprio, que vence este
     * {@code @ConditionalOnMissingBean}.
     */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.conversation.form.FormRegistry formRegistry() {
        return br.com.archflow.conversation.form.InMemoryFormRegistry.withTemplates();
    }

    /**
     * Store de conversas suspensas — default em memória (perde suspend/resume no
     * restart). Sob {@code archflow.persistence.jdbc.enabled=true},
     * {@code JdbcPersistenceConfiguration} fornece a versão durável, que vence
     * este {@code @ConditionalOnMissingBean}.
     */
    @Bean
    @ConditionalOnMissingBean
    @ConditionalOnProperty(name = "archflow.persistence.jdbc.enabled", havingValue = "false", matchIfMissing = true)
    public br.com.archflow.conversation.state.SuspendedConversationStore suspendedConversationStore() {
        return new br.com.archflow.conversation.state.InMemorySuspendedConversationStore();
    }

    @Bean
    @ConditionalOnMissingBean
    public ConversationManager conversationManager(
            br.com.archflow.conversation.state.SuspendedConversationStore suspendedConversationStore) {
        return new ConversationManager(java.time.Duration.ofMinutes(30), suspendedConversationStore);
    }

    /**
     * Transcrição das conversas (registro + mensagens) — default em memória. Sob
     * {@code archflow.persistence.jdbc.enabled=true}, {@code JdbcPersistenceConfiguration} fornece a
     * durável, que vence este {@code @ConditionalOnMissingBean}.
     */
    @Bean
    @ConditionalOnMissingBean
    @ConditionalOnProperty(name = "archflow.persistence.jdbc.enabled", havingValue = "false", matchIfMissing = true)
    public br.com.archflow.conversation.domain.ConversationRepository conversationRepository() {
        return new br.com.archflow.conversation.domain.InMemoryConversationRepository();
    }

    /**
     * O repositório é o que torna a transcrição durável: o JDBC existia e era anunciado no log, mas o
     * serviço guardava as mensagens num mapa próprio, e as tabelas ficavam vazias (RCHFLW-181).
     */
    @Bean
    @ConditionalOnMissingBean
    public ConversationService conversationService(ConversationManager conversationManager,
            br.com.archflow.conversation.domain.ConversationRepository conversationRepository) {
        return new DefaultConversationService(conversationManager, conversationRepository);
    }

    // =========================================================================
    // Controller implementations — Events
    // =========================================================================

    @Bean
    @ConditionalOnMissingBean
    @ConditionalOnProperty(name = "archflow.persistence.jdbc.enabled", havingValue = "false", matchIfMissing = true)
    public AgentInvocationQueue agentInvocationQueue() {
        return new InMemoryAgentInvocationQueue();
    }

    @Bean
    @ConditionalOnMissingBean
    public EventControllerImpl eventControllerImpl(AgentInvocationQueue agentInvocationQueue) {
        return new EventControllerImpl(agentInvocationQueue);
    }

    @Bean
    @ConditionalOnMissingBean
    public EventIngestControllerImpl eventIngestControllerImpl(EventStreamRegistry registry) {
        return new EventIngestControllerImpl(registry);
    }

    // =========================================================================
    // Controller implementations — Marketplace
    // =========================================================================

    @Bean
    @ConditionalOnMissingBean
    public MarketplaceControllerImpl marketplaceControllerImpl() {
        return new MarketplaceControllerImpl(
                ExtensionRegistry.getInstance(),
                new ExtensionInstaller(java.nio.file.Path.of(System.getProperty("java.io.tmpdir"), "archflow-extensions")));
    }

    // =========================================================================
    // Controller implementations — Templates
    // =========================================================================

    @Bean
    @ConditionalOnMissingBean
    public TemplateControllerImpl templateControllerImpl() {
        return new TemplateControllerImpl();
    }

    // =========================================================================
    // Controller implementations — Workflow
    // =========================================================================

    @Bean
    @ConditionalOnMissingBean
    public WorkflowConfigControllerImpl workflowConfigControllerImpl(
            br.com.archflow.api.mcp.McpInspectionController mcpInspectionController,
            org.springframework.beans.factory.ObjectProvider<GlobalConfigControllerImpl> globalConfig,
            br.com.archflow.langchain4j.provider.TenantModelPolicy tenantModelPolicy,
            @Value("${archflow.llm.provider:openai}") String platformProvider,
            @Value("${archflow.llm.model:gpt-4o-mini}") String platformModel) {
        // Os servidores do seletor do editor são os da inspeção (McpInspectionController.listServerNames): o Linktor
        // quando ligado em /admin/linktor para o tenant da requisição — sem restart — e os de archflow.mcp.servers.<ref>.
        // Antes a lista era só o Linktor, e o nó "MCP tool" de um fluxo com mcpServer: "vendax" abria vazio, inclusive
        // para o ADMIN, que via esses servidores pela rota de administração (RCHFLW-267). Lida a cada pedido. De todos
        // vai só o nome: a rota é de quem está autenticado (VIEWER inclusive), e o editor só usa o nome. Endereço e
        // token de archflow.mcp.servers, e o comando MCP e a URL da API do Linktor — configuração de administração
        // que a rota /api/admin/linktor já guarda só para ADMIN —, ficam no servidor (RCHFLW-233).
        WorkflowConfigControllerImpl controller = new WorkflowConfigControllerImpl(() ->
                mcpInspectionController.listServerNames().stream().map(nome ->
                        br.com.archflow.api.linktor.impl.LinktorConfigControllerImpl.SERVER_NAME.equals(nome)
                                ? new br.com.archflow.api.workflow.dto.McpServerDto(nome, "stdio", null, null, 0)
                                : new br.com.archflow.api.workflow.dto.McpServerDto(nome, "http", null, null, 0)
                ).toList());
        // Seletor de modelos = catálogo ativo ∩ permitidos do tenant da requisição (RCHFLW-79). O
        // tenant é o do JWT/impersonação; "nenhum tenant" (__default__) não tem restrição — a mesma
        // regra da execução, que usa a mesma política.
        GlobalConfigControllerImpl catalog = globalConfig.getIfAvailable();
        if (catalog != null) {
            controller.setModelCatalog(catalog::activeModels, () -> {
                String tenant = TenantContext.currentTenantId();
                return br.com.archflow.langchain4j.provider.TenantKeyResolver.isNoTenant(tenant)
                        ? java.util.Optional.empty()
                        : tenantModelPolicy.allowedModels(tenant);
            }, platformProvider, platformModel);
        }
        return controller;
    }

    @Bean
    @ConditionalOnMissingBean
    @ConditionalOnProperty(name = "archflow.persistence.jdbc.enabled", havingValue = "false", matchIfMissing = true)
    public br.com.archflow.engine.persistence.FlowRepository flowRepository() {
        return new br.com.archflow.agent.persistence.InMemoryFlowRepository();
    }

    /**
     * Shared flow state store (design-0005 step 4): one {@link br.com.archflow.engine.core.StateManager}
     * used by the engine, the OrchestrateStep (to materialize the dynamic tree)
     * and the execution controller (to read it back). In-memory for dev.
     *
     * <p>Desligado quando {@code archflow.persistence.jdbc.enabled=true} — aí o
     * {@link JdbcPersistenceConfiguration} fornece o StateManager durável
     * (mutuamente exclusivo pela mesma propriedade, sem corrida de ordenação).
     */
    @Bean
    @ConditionalOnMissingBean
    @ConditionalOnProperty(name = "archflow.persistence.jdbc.enabled", havingValue = "false", matchIfMissing = true)
    public br.com.archflow.engine.core.StateManager stateManager() {
        return new br.com.archflow.api.flow.InMemoryStateManager();
    }

    /**
     * Runtime store dos workflows do designer — default em memória (workflows e
     * execuções se perdem no restart). Sob {@code archflow.persistence.jdbc.enabled=true},
     * {@code JdbcPersistenceConfiguration} fornece o {@code JdbcWorkflowRuntimeStore}
     * durável (mutuamente exclusivo pela mesma propriedade).
     */
    @Bean
    @ConditionalOnMissingBean
    @ConditionalOnProperty(name = "archflow.persistence.jdbc.enabled", havingValue = "false", matchIfMissing = true)
    public br.com.archflow.api.web.workflow.WorkflowRuntimeStore workflowRuntimeStore() {
        return new br.com.archflow.api.web.workflow.InMemoryWorkflowRuntimeStore();
    }

    /**
     * The real, async {@link br.com.archflow.engine.api.FlowEngine} (design-0005
     * step 1): virtual-thread execution with backpressure and pause/resume/cancel,
     * wired from its collaborators (in-memory state for dev). Turns the previously
     * dormant engine into a usable async executor for every workflow.
     */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.engine.api.FlowEngine flowEngine(
            br.com.archflow.engine.persistence.FlowRepository flowRepository,
            EventStreamRegistry eventStreamRegistry,
            RunningFlowsRegistry runningFlowsRegistry,
            br.com.archflow.engine.core.StateManager stateManager,
            br.com.archflow.api.web.workflow.WorkflowRuntimeStore runtimeStore,
            br.com.archflow.agent.metrics.MetricsCollector metricsCollector,
            br.com.archflow.api.admin.observability.impl.TraceStoreRecorder traceStoreRecorder,
            br.com.archflow.api.usage.RegistroDeUso registroDeUso,
            @Value("${archflow.flow.strict-conditions:false}") boolean strictConditions,
            org.springframework.beans.factory.ObjectProvider<br.com.archflow.api.agent.mcp.McpAgentHost>
                    mcpAgentHost,
            br.com.archflow.api.linktor.publisher.LinktorFlowPublisher linktorFlowPublisher,
            org.springframework.beans.factory.ObjectProvider<
                    br.com.archflow.api.approval.impl.ApprovalRequestedSignal> approvalRequestedSignal) {
        // Registered before create(): the factory snapshots process-wide
        // listeners into the engine's composite lifecycle listener.
        br.com.archflow.engine.lifecycle.FlowLifecycleListeners.register(
                new br.com.archflow.api.flow.StepRecordingListener(runtimeStore));
        // O publicador do Linktor entra aqui, como parâmetro, e não no próprio bean (RCHFLW-112): ele se
        // registrava ao nascer, e nada obrigava o Spring a criá-lo antes deste motor — que é declarado
        // antes e fotografa o registro no create(). O motor nascia sem ele, e um fluxo com conversationId
        // terminava COMPLETED sem publicar e sem log. A dependência explícita fixa a ordem.
        br.com.archflow.engine.lifecycle.FlowLifecycleListeners.register(linktorFlowPublisher);
        // Parâmetro pelo mesmo motivo: o sweeper precisa saber, na hora, do pedido que um portão abriu.
        // ObjectProvider para um contexto parcial (só o motor) continuar montável; sem o aviso, o
        // sweeper volta a ver o pedido novo só no intervalo.
        br.com.archflow.engine.lifecycle.FlowLifecycleListeners.register(approvalRequestedSignal.getIfAvailable());
        // Toda travessia ganha um contador de uso e o relata no fim (RCHFLW-75): editor, lista,
        // retomada e MCP passam pelo motor, e só o VendaX punha contador no contexto.
        br.com.archflow.engine.lifecycle.FlowLifecycleListeners.register(
                new br.com.archflow.api.usage.RegistroDeUsoListener(registroDeUso));
        // A retomada (fila de aprovações, /resume) ganha o host de MCP como o /execute (RCHFLW-48): a
        // chave dele é transient, não volta do checkpoint, e o nó mcp-agent depois de um portão
        // falhava só depois que o humano aprovou. ObjectProvider, resolvido a cada retomada: o
        // host depende do runner, e o motor não deve forçar essa cadeia na própria criação.
        return br.com.archflow.api.flow.FlowEngineFactory.create(
                flowRepository, eventStreamRegistry, runningFlowsRegistry, stateManager,
                metricsCollector, traceStoreRecorder, 16, 3_600_000L, 8, strictConditions,
                ctx -> br.com.archflow.api.agent.mcp.McpAgentHost.inject(ctx, mcpAgentHost.getIfAvailable()));
    }

    /**
     * Cadeia de interceptores aplicada a cada invocação de componente pelo
     * {@code ComponentStep}. A cadeia existia completa em archflow-agent —
     * inclusive com {@code beforeExecute} capaz de abortar a execução — e não
     * tinha nenhum chamador em produção; era um ponto de extensão inalcançável.
     *
     * <p>O default traz apenas interceptores aditivos (log e métricas). Cache e
     * guardrails ficam de fora de propósito: ligá-los por default mudaria o
     * comportamento de fluxos existentes. Um deployment que os queira declara
     * o próprio bean.
     */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.agent.tool.ToolInterceptorChain toolInterceptorChain(
            @Value("${archflow.tools.log-input:false}") boolean logInput) {
        return br.com.archflow.agent.tool.ToolInterceptorChain.builder()
                .addInterceptor(new br.com.archflow.agent.tool.interceptor.LoggingInterceptor(
                        logInput, false, false))
                .addInterceptor(new br.com.archflow.agent.tool.interceptor.MetricsInterceptor())
                .build();
    }

    @Bean
    @ConditionalOnMissingBean
    public WorkflowYamlBridge workflowYamlBridge() {
        return new WorkflowYamlBridge();
    }

    /**
     * MCP server exposing the stored workflows as tools (Onda E): the
     * counterpart of the platform's MCP-client support, served by
     * {@code SpringMcpServerController} at {@code POST /mcp}.
     */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.mcp.server.WorkflowMcpServer workflowMcpServer(
            br.com.archflow.api.web.workflow.WorkflowRuntimeStore runtimeStore,
            br.com.archflow.api.flow.WorkflowDeserializer workflowDeserializer,
            br.com.archflow.engine.api.FlowEngine flowEngine,
            br.com.archflow.engine.persistence.FlowRepository flowRepository,
            com.fasterxml.jackson.databind.ObjectMapper jackson2ObjectMapper,
            br.com.archflow.api.agent.mcp.McpAgentHost mcpAgentHost) {
        return new br.com.archflow.api.mcp.server.WorkflowMcpServer(
                runtimeStore, workflowDeserializer, flowEngine, flowRepository, jackson2ObjectMapper,
                mcpAgentHost);
    }

    // =========================================================================
    // Controller implementations — Agent
    // =========================================================================

    @Bean
    @ConditionalOnMissingBean
    public AgentControllerImpl agentControllerImpl(AgentInvocationQueue agentInvocationQueue) {
        return new AgentControllerImpl(agentInvocationQueue);
    }

    // =========================================================================
    // Scheduled triggers (Quartz)
    // =========================================================================

    @Bean(destroyMethod = "shutdown")
    @ConditionalOnMissingBean
    @ConditionalOnProperty(name = JDBC_ENABLED, havingValue = "false", matchIfMissing = true)
    public org.quartz.Scheduler quartzScheduler() throws org.quartz.SchedulerException {
        // In-memory Quartz scheduler — sufficient for single-instance dev
        // deployments. Production clusters should override this bean with
        // a JDBC-backed scheduler for job persistence across restarts.
        org.quartz.impl.StdSchedulerFactory factory = new org.quartz.impl.StdSchedulerFactory();
        java.util.Properties props = new java.util.Properties();
        props.setProperty("org.quartz.scheduler.instanceName", "archflow-triggers");
        props.setProperty("org.quartz.threadPool.class", "org.quartz.simpl.SimpleThreadPool");
        props.setProperty("org.quartz.threadPool.threadCount", "4");
        props.setProperty("org.quartz.jobStore.class", "org.quartz.simpl.RAMJobStore");
        factory.initialize(props);
        org.quartz.Scheduler scheduler = factory.getScheduler();
        scheduler.start();
        return scheduler;
    }

    /**
     * Registro dos gatilhos agendados. Em memória por default (dev), junto do {@code RAMJobStore} acima; o
     * durável vive em {@link JdbcPersistenceConfiguration} (migration V6_15), junto do {@code JobStoreTX} —
     * registro e jobs do Quartz sobrevivem, ou não, ao restart juntos (RCHFLW-187).
     */
    @Bean
    @ConditionalOnMissingBean
    @ConditionalOnProperty(name = JDBC_ENABLED, havingValue = "false", matchIfMissing = true)
    public br.com.archflow.api.triggers.store.ScheduledTriggerStore scheduledTriggerStore() {
        return new br.com.archflow.api.triggers.store.InMemoryScheduledTriggerStore();
    }

    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.triggers.ScheduledTriggerController scheduledTriggerController(
            org.quartz.Scheduler scheduler,
            AgentInvocationQueue agentInvocationQueue,
            org.springframework.beans.factory.ObjectProvider<
                    br.com.archflow.api.agent.invocation.AgentInvocationResultStore> agentInvocationResultStore,
            br.com.archflow.api.triggers.store.ScheduledTriggerStore scheduledTriggerStore,
            br.com.archflow.plugin.api.catalog.ComponentCatalog componentCatalog) {
        // O store de resultados dá ao gatilho o desfecho do último disparo (RCHFLW-104): sem ele o
        // "Com falha" da tela contava só a falha de enfileirar, nunca a do agente. O catálogo é o mesmo em que
        // o consumidor da fila procura o agente: um agente desconhecido é recusado ao salvar (RCHFLW-191).
        return new br.com.archflow.api.triggers.impl.ScheduledTriggerControllerImpl(
                scheduler, agentInvocationQueue, agentInvocationResultStore.getIfAvailable(), scheduledTriggerStore,
                agentId -> componentCatalog.getComponent(agentId).isPresent());
    }

    // =========================================================================
    // Catalog (agents/assistants/tools + langchain4j adapters)
    // =========================================================================

    /**
     * Carrega plugins de um diretório de fat-jars, quando
     * {@code archflow.plugins.directory} aponta para um.
     *
     * <p><b>Opt-in de propósito, e não por acaso.</b> Carregar um jar executa
     * {@code ComponentPlugin.onLoad} e os inicializadores estáticos das suas
     * classes — <b>código arbitrário, sem sandbox, com os privilégios da JVM</b>
     * (filesystem, rede, variáveis de ambiente, segredos). Ligar isso por
     * default transformaria um diretório numa porta de execução remota. Só
     * aponte para um diretório cujos jars você produziu ou audita.
     *
     * <p>Diretório ausente ou vazio não é erro — carrega nada. Um jar que falha
     * ao carregar É erro, e falha alto: um plugin quebrado sumindo em silêncio
     * faria o workflow que depende dele falhar depois, de forma misteriosa.
     */
    @Bean(destroyMethod = "close")
    @ConditionalOnMissingBean
    @ConditionalOnProperty(name = "archflow.plugins.directory")
    public br.com.archflow.plugin.loader.ArchflowPluginManager archflowPluginManager(
            @Value("${archflow.plugins.directory:}") String pluginsDirectory) {
        var manager = new br.com.archflow.plugin.loader.ArchflowPluginManager();
        if (pluginsDirectory == null || pluginsDirectory.isBlank()) {
            log.info("archflow.plugins.directory vazio — nenhum plugin externo carregado");
            return manager;
        }
        log.warn("Carregando plugins de {} — jars de plugin executam código SEM SANDBOX "
                + "com os privilégios desta JVM; só use jars confiáveis", pluginsDirectory);
        java.util.List<String> loaded =
                manager.loadFromDirectory(java.nio.file.Path.of(pluginsDirectory));
        log.info("{} plugin(s) externo(s) carregado(s): {}", loaded.size(), loaded);
        return manager;
    }

    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.plugin.api.catalog.ComponentCatalog componentCatalog(
            org.springframework.beans.factory.ObjectProvider<
                    br.com.archflow.plugin.loader.ArchflowPluginManager> pluginManager) {
        br.com.archflow.plugin.api.catalog.ComponentCatalog catalog = seedBuiltIns();
        // O manager mantém catálogo próprio; os componentes dele são copiados
        // para o do app, que é o que o ComponentStep resolve.
        var manager = pluginManager.getIfAvailable();
        if (manager != null) {
            int copied = 0;
            for (var meta : manager.getCatalog().listComponents()) {
                var component = manager.getCatalog().getComponent(meta.id()).orElse(null);
                if (component != null) {
                    // O manager só chama onLoad; sem initialize o plugin falharia em todo uso direto.
                    // Falha aqui é só aviso: o nó o inicializa com a própria config.
                    br.com.archflow.api.flow.CatalogComponents.initializeOnRegistration(component);
                    catalog.register(component);
                    copied++;
                }
            }
            if (copied > 0) {
                log.info("Component catalog: {} componente(s) de plugin externo registrado(s)", copied);
            }
        }
        return catalog;
    }

    private br.com.archflow.plugin.api.catalog.ComponentCatalog seedBuiltIns() {
        // Dev-friendly default so the catalog is never null. Seeds built-in
        // plugins via reflection so they show up in the UI without
        // forcing a hard dependency loop — if a plugin jar is missing
        // from the deployment classpath it is silently skipped.
        br.com.archflow.plugin.api.catalog.ComponentCatalog catalog =
                new br.com.archflow.plugin.api.catalog.DefaultComponentCatalog();
        String[] builtIns = {
                "br.com.archflow.plugins.agents.ConversationalAgent",
                "br.com.archflow.plugins.agents.ResearchAgent",
                "br.com.archflow.plugins.agents.DataAnalysisAgent",
                "br.com.archflow.plugins.agents.MonitoringAgent",
                "br.com.archflow.plugins.assistants.TechSupportAssistant",
                "br.com.archflow.plugins.tools.TextTransformTool",
                // Laço agente↔tools MCP como passo de fluxo. Mora aqui, e não num jar de plugin,
                // porque o McpAgentRunner que ele embrulha é deste módulo — o que também significa
                // que levá-lo ao agente local exige extrair os dois para um módulo compartilhado.
                "br.com.archflow.api.agent.mcp.McpAgentComponent"
        };
        java.util.List<String> registered = new java.util.ArrayList<>();
        java.util.List<String> failed = new java.util.ArrayList<>();
        for (String className : builtIns) {
            try {
                Class<?> cls = Class.forName(className);
                Object instance = cls.getDeclaredConstructor().newInstance();
                if (instance instanceof br.com.archflow.model.ai.AIComponent aic) {
                    // Registrado sem initialize, todo embutido respondia "not initialized" (RCHFLW-15).
                    // O mcp-agent fica de fora: sem systemPrompt ele não inicializa, e todo nó dele já
                    // ganha instância própria no DefaultFlowStepFactory.
                    if (!(aic instanceof br.com.archflow.api.agent.mcp.McpAgentComponent)) {
                        br.com.archflow.api.flow.CatalogComponents.initializeOnRegistration(aic);
                    }
                    catalog.register(aic);
                    registered.add(className);
                }
            } catch (ClassNotFoundException e) {
                // Jar do plugin fora do classpath é uma configuração válida,
                // mas precisa ficar visível — workflows que dependem dele
                // falhariam de forma misteriosa.
                failed.add(className + " (not on classpath)");
            } catch (Throwable e) {
                failed.add(className + " (failed to construct: " + e.getMessage() + ")");
                log.warn("Built-in plugin {} failed to construct", className, e);
            }
        }
        log.info("Component catalog: {} built-in plugin(s) registered", registered.size());
        if (!failed.isEmpty()) {
            log.warn("Component catalog: {} built-in plugin(s) NOT available: {}",
                    failed.size(), failed);
        }
        return catalog;
    }

    /**
     * Agente genérico com o LLM da plataforma (RCHFLW-113): o sub-agente de propósito geral da orquestração
     * dinâmica e um agente de verdade no seletor do gatilho. Entra no catálogo depois de todos os beans
     * prontos, e só com LLM e chave — sem eles não é oferecido nem roteado.
     */
    @Bean
    public org.springframework.beans.factory.SmartInitializingSingleton generalPurposeAgentRegistrar(
            br.com.archflow.plugin.api.catalog.ComponentCatalog componentCatalog,
            org.springframework.beans.factory.ObjectProvider<
                    br.com.archflow.langchain4j.provider.LLMConfigResolver> llmConfigResolver,
            org.springframework.beans.factory.ObjectProvider<
                    br.com.archflow.model.config.ResolvedLLMConfig> platformDefaultLLMConfig) {
        return () -> br.com.archflow.api.orchestration.GeneralPurposeAgent.registerIfAvailable(componentCatalog,
                llmConfigResolver.getIfAvailable(), platformDefaultLLMConfig.getIfAvailable());
    }

    @Bean
    @ConditionalOnMissingBean
    public CatalogController catalogController(
            br.com.archflow.plugin.api.catalog.ComponentCatalog componentCatalog) {
        return new CatalogControllerImpl(componentCatalog);
    }

    /**
     * Roteador descriptor-driven que escolhe o melhor agente/componente para uma
     * query (keywords {@literal >} capabilities {@literal >} tags {@literal >} texto).
     */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.plugin.api.catalog.ComponentQueryRouter componentQueryRouter(
            br.com.archflow.plugin.api.catalog.ComponentCatalog componentCatalog) {
        return new br.com.archflow.plugin.api.catalog.DefaultComponentQueryRouter(componentCatalog);
    }

    // =========================================================================
    // Skills (read + activate/deactivate adapter)
    // =========================================================================

    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.langchain4j.skills.SkillsManager skillsManager(
            @Value("${archflow.skills.directory:}") String skillsDirectory) {
        br.com.archflow.langchain4j.skills.SkillsManager manager =
                new br.com.archflow.langchain4j.skills.SkillsManager();
        if (skillsDirectory != null && !skillsDirectory.isBlank()) {
            try {
                br.com.archflow.langchain4j.skills.FileSystemSkillLoader loader =
                        new br.com.archflow.langchain4j.skills.FileSystemSkillLoader(
                                java.nio.file.Path.of(skillsDirectory));
                manager.loadFrom(loader);
            } catch (Exception e) {
                // Segue com o catálogo vazio (a API não deve cair por um diretório de skills), mas não em
                // silêncio: sem o log a página Skills ficava vazia e nada dizia por quê (RCHFLW-66).
                log.error("Failed to load skills from archflow.skills.directory={}: {}",
                        skillsDirectory, e.getMessage(), e);
            }
        }
        return manager;
    }

    /**
     * Skills ativas por tenant. Em memória por default (dev); o durável vive em
     * {@link JdbcPersistenceConfiguration} (migration V6_14) — é o que faz o switch sobreviver a restart.
     */
    @Bean
    @ConditionalOnMissingBean
    @ConditionalOnProperty(name = JDBC_ENABLED, havingValue = "false", matchIfMissing = true)
    public br.com.archflow.api.skills.store.SkillActivationStore skillActivationStore() {
        return new br.com.archflow.api.skills.store.InMemorySkillActivationStore();
    }

    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.skills.SkillsController skillsController(
            br.com.archflow.langchain4j.skills.SkillsManager skillsManager,
            br.com.archflow.api.skills.store.SkillActivationStore skillActivationStore) {
        return new br.com.archflow.api.skills.impl.SkillsControllerImpl(skillsManager, skillActivationStore);
    }

    // =========================================================================
    // MCP inspection (read-only)
    // =========================================================================

    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.mcp.McpInspectionController mcpInspectionController(
            br.com.archflow.api.linktor.LinktorConfigController linktorConfigController,
            org.springframework.beans.factory.ObjectProvider<br.com.archflow.api.agent.mcp.McpAgentHost>
                    mcpAgentHost) {
        // Built-in integrations register their suppliers here. Other
        // deployments are free to override this bean entirely.
        java.util.Map<String, java.util.function.Supplier<br.com.archflow.langchain4j.mcp.McpClient>> registry =
                new java.util.LinkedHashMap<>();
        java.util.Map<String, java.util.function.Function<String, br.com.archflow.langchain4j.mcp.McpClient>>
                porTenant = new java.util.LinkedHashMap<>();
        // O Linktor é por tenant: o processo sobe com o comando e a chave que o tenant salvou em /admin/linktor. Num
        // registro de client único o cache era só pelo nome, e o processo do primeiro tenant atendia os outros, com a
        // chave dele (RCHFLW-267). O tenant da chave do cache é o da requisição (TenantContext), o mesmo que o
        // clientSupplier lê, na mesma thread.
        porTenant.put(
                br.com.archflow.api.linktor.impl.LinktorConfigControllerImpl.SERVER_NAME,
                tenant -> {
                    var supplier = linktorConfigController.clientSupplier();
                    var client = supplier.get();
                    if (client == null) {
                        throw new IllegalStateException(
                                "Linktor integration is disabled or mcpCommand is empty");
                    }
                    return client;
                });
        registrarServidoresDoHost(registry, porTenant, mcpAgentHost.getIfAvailable());
        // Desativado em /admin/linktor, o Linktor sai da lista, com a mesma regra do seletor do editor
        // (workflowConfigControllerImpl), lida a cada pedido (RCHFLW-194).
        java.util.Map<String, java.util.function.BooleanSupplier> disponivel = java.util.Map.of(
                br.com.archflow.api.linktor.impl.LinktorConfigControllerImpl.SERVER_NAME, () -> {
                    var cfg = linktorConfigController.get();
                    return cfg.enabled() && cfg.mcpCommand() != null && !cfg.mcpCommand().isBlank();
                });
        var inspecao = new br.com.archflow.api.mcp.impl.McpInspectionControllerImpl(
                registry, porTenant, TenantContext::currentTenantId, disponivel);
        // Salvo em /admin/linktor com outra chave ou outro comando, o processo em cache daquele tenant é descartado; o
        // próximo sobe com a configuração nova.
        linktorConfigController.aoMudarConfiguracao(tenant -> inspecao.esquecer(
                br.com.archflow.api.linktor.impl.LinktorConfigControllerImpl.SERVER_NAME, tenant));
        return inspecao;
    }

    /**
     * Põe na inspeção os servidores de {@code archflow.mcp.servers.<ref>}, sob o mesmo {@code ref}
     * que o nó 'mcp-agent' usa.
     *
     * <p>Antes a tela só via o Linktor: os servidores do agente moravam em outro bean e nunca entravam
     * no registro, então justamente os que o fluxo chama não podiam ser inspecionados (RCHFLW-100).
     * A fonte é o próprio host, e não uma segunda leitura da configuração, para que a tela e a
     * execução não discordem sobre quais servidores existem.</p>
     *
     * <p>O client é próprio da inspeção, e não o do host: o registro fecha os seus no shutdown, e
     * fechar um client do host derrubaria a sessão de uma execução. Vai com o tenant de quem olha (o
     * mesmo {@code X-TENANT-ID} que o host manda numa execução desse tenant): sem ele, um servidor
     * que responde por tenant — o próprio {@code /mcp} do archflow — mostraria o catálogo do tenant
     * padrão, não o que o nó recebe.</p>
     *
     * <p>Só o {@link br.com.archflow.api.agent.mcp.ConfiguredMcpAgentHost} expõe a lista de
     * servidores. Outro host (um bean sobrescrito, um decorador) deixa a tela só com as integrações
     * embutidas — e isso fica no log, senão o sintoma do RCHFLW-100 voltaria sem rastro.</p>
     *
     * <p>Um {@code ref} com o nome do Linktor não substitui a integração existente: fica de fora com
     * aviso, porque trocar em silêncio o que a tela mostra sob esse nome confundiria os dois.</p>
     */
    static void registrarServidoresDoHost(
            java.util.Map<String, java.util.function.Supplier<br.com.archflow.langchain4j.mcp.McpClient>> registry,
            java.util.Map<String, java.util.function.Function<String, br.com.archflow.langchain4j.mcp.McpClient>>
                    porTenant,
            br.com.archflow.api.agent.mcp.McpAgentHost host) {
        if (host == null) {
            log.info("Inspeção MCP: sem bean McpAgentHost; a tela mostra só as integrações embutidas");
            return;
        }
        if (!(host instanceof br.com.archflow.api.agent.mcp.ConfiguredMcpAgentHost configurado)) {
            log.warn("Inspeção MCP: o McpAgentHost é {} e não expõe os servidores; a tela mostra só as "
                    + "integrações embutidas, sem os de archflow.mcp.servers", host.getClass().getName());
            return;
        }
        configurado.servers().forEach((ref, server) -> {
            // As integrações embutidas podem estar em qualquer dos dois registros (o Linktor é por tenant).
            if (registry.containsKey(ref) || porTenant.containsKey(ref)) {
                log.warn("Inspeção MCP: o servidor '{}' de archflow.mcp.servers tem o nome de uma "
                        + "integração já registrada e não aparece na tela de inspeção", ref);
                return;
            }
            porTenant.put(ref, tenant -> new br.com.archflow.langchain4j.mcp.client.HttpMcpClient(
                    server.baseUrl(), server.serviceToken(), tenant));
        });
    }

    // =========================================================================
    // Linktor runtime config
    // =========================================================================

    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.linktor.LinktorHttpClient linktorHttpClient(
            br.com.archflow.api.linktor.LinktorConfigController linktorConfigController) {
        return new br.com.archflow.api.linktor.LinktorHttpClient(linktorConfigController);
    }

    /**
     * Registers a Linktor-backed {@link br.com.archflow.model.escalation.EscalationChannel}
     * both as a Spring bean and as the process-wide default consumed by
     * reflection-loaded plugin agents via
     * {@link br.com.archflow.model.escalation.EscalationChannels#getDefault()}.
     */
    @Bean
    @ConditionalOnMissingBean(br.com.archflow.model.escalation.EscalationChannel.class)
    public br.com.archflow.model.escalation.EscalationChannel linktorEscalationChannel(
            br.com.archflow.api.linktor.LinktorHttpClient linktorHttpClient) {
        br.com.archflow.model.escalation.EscalationChannel ch =
                new br.com.archflow.api.linktor.escalation.LinktorEscalationChannel(linktorHttpClient);
        br.com.archflow.model.escalation.EscalationChannels.setDefault(ch);
        return ch;
    }

    /**
     * Registers the Linktor flow publisher so any flow whose
     * {@link br.com.archflow.model.engine.ExecutionContext} carries a
     * {@code conversationId} has its final output automatically posted
     * as a Linktor message when the flow completes.
     *
     * <p>Quem o liga ao motor é o bean {@code flowEngine}, que o recebe como parâmetro e o registra
     * antes de criar o motor. Registrar aqui não bastava: o motor fotografa o registro ao nascer, e
     * sem dependência entre os dois beans ele nascia primeiro (RCHFLW-112).</p>
     *
     * <p>Uma execução cujo {@code conversationId} é de uma conversa do próprio archflow (chat, nó Formulário) não veio
     * do Linktor e não é publicada lá. As conversas entram por {@code ObjectProvider}, resolvidas na hora: o
     * publicador nasce antes do motor, e um contexto sem conversas publica como antes.</p>
     */
    @Bean
    @ConditionalOnMissingBean(br.com.archflow.api.linktor.publisher.LinktorFlowPublisher.class)
    public br.com.archflow.api.linktor.publisher.LinktorFlowPublisher linktorFlowPublisher(
            br.com.archflow.api.linktor.LinktorHttpClient linktorHttpClient,
            org.springframework.beans.factory.ObjectProvider<ConversationService> conversations) {
        return new br.com.archflow.api.linktor.publisher.LinktorFlowPublisher(linktorHttpClient, conversationId -> {
            ConversationService service = conversations.getIfAvailable();
            return service != null && (service.getRecord(conversationId).isPresent()
                    || service.getById(conversationId).isPresent());
        });
    }

    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.linktor.LinktorConfigController linktorConfigController(
            @Value("${archflow.linktor.enabled:false}") boolean enabled,
            @Value("${archflow.linktor.apiBaseUrl:http://localhost:8081/api/v1}") String apiBaseUrl,
            @Value("${archflow.linktor.apiKey:}") String apiKey,
            @Value("${archflow.linktor.accessToken:}") String accessToken,
            @Value("${archflow.linktor.mcpCommand:}") String mcpCommand,
            @Value("${archflow.linktor.timeoutSeconds:30}") long timeoutSeconds) {
        return new br.com.archflow.api.linktor.impl.LinktorConfigControllerImpl(
                new br.com.archflow.api.linktor.dto.LinktorConfigDto(
                        enabled, apiBaseUrl, apiKey, accessToken, mcpCommand, timeoutSeconds));
    }

    // =========================================================================
    // BrainSentry runtime config
    // =========================================================================

    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.brainsentry.BrainSentryConfigController brainSentryConfigController(
            @Value("${archflow.brainsentry.baseUrl:}") String baseUrl,
            @Value("${archflow.brainsentry.apiKey:}") String apiKey,
            @Value("${archflow.brainsentry.tenantId:}") String tenantId,
            @Value("${archflow.brainsentry.maxTokenBudget:2000}") int budget,
            @Value("${archflow.brainsentry.deepAnalysis:false}") boolean deep,
            @Value("${archflow.brainsentry.timeoutSeconds:10}") long timeoutSeconds,
            @Value("${archflow.brainsentry.enabled:false}") boolean enabled) {
        br.com.archflow.api.brainsentry.dto.BrainSentryConfigDto initial =
                new br.com.archflow.api.brainsentry.dto.BrainSentryConfigDto(
                        enabled, baseUrl, apiKey, tenantId,
                        budget, deep, timeoutSeconds);
        return new br.com.archflow.api.brainsentry.impl.BrainSentryConfigControllerImpl(initial);
    }

    // =========================================================================
    // LLM config resolution (per-step/agent/flow/tenant model overrides)
    // =========================================================================

    /**
     * Chave de LLM por tenant, com fallback para a da plataforma:
     * {@code archflow.llm.tenant-keys.<tenant>.<provider>}, depois {@code archflow.llm.keys.<provider>}
     * (env {@code ARCHFLOW_LLM_KEYS_OPENROUTER}), depois {@code archflow.llm.api-key} quando o provider
     * é o {@code archflow.llm.provider} (formato em {@link LlmKeyBinding}).
     *
     * <p>Era {@code NOOP}: o nó {@code llm-chat} (ponte de adapters) só achava chave se ela estivesse
     * escrita no JSON do fluxo. Agora os três consumidores — adapter, agentes ({@code llmConfigResolver})
     * e decisão ({@code decisionKeys}) — leem este bean. Produtos (VendaX, cofre de segredos) continuam
     * podendo sobrepô-lo.
     */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.langchain4j.provider.TenantKeyResolver tenantKeyResolver(
            org.springframework.core.env.Environment env) {
        return LlmKeyBinding.tenantKeyResolver(env);
    }

    /**
     * Modelos que cada tenant pode usar ({@code allowedModels} do cadastro de tenants, RCHFLW-79),
     * conferidos na execução pelos dois caminhos de LLM: agentes ({@code llmConfigResolver}) e nós de
     * chat ({@code DefaultFlowStepFactory}). Sem cadastro (tenant desconhecido ou lista vazia) não há
     * restrição. Um produto com cadastro próprio sobrepõe o bean.
     *
     * <p>Antes da regra do tenant vale a da plataforma (RCHFLW-248): modelo desligado em
     * /admin/global não executa para nenhum tenant — desligar só tirava o modelo do seletor, e o fluxo
     * que já o usava seguia rodando.
     */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.langchain4j.provider.TenantModelPolicy tenantModelPolicy(
            org.springframework.beans.factory.ObjectProvider<TenantControllerImpl> tenants,
            org.springframework.beans.factory.ObjectProvider<GlobalConfigControllerImpl> globalConfig,
            @Value("${archflow.llm.model:gpt-4o-mini}") String platformModel) {
        br.com.archflow.langchain4j.provider.TenantModelPolicy porTenant = tenantId -> {
            TenantControllerImpl controller = tenants.getIfAvailable();
            return controller == null ? java.util.Optional.empty() : controller.allowedModels(tenantId);
        };
        return porTenant.withDisabledModels(() -> modelosDesligados(globalConfig.getIfAvailable(), platformModel));
    }

    /**
     * Os ids desligados no catálogo da Configuração global (o que está no catálogo e não está entre os
     * ativos). Modelo fora do catálogo não entra: o catálogo é a semente {@code archflow.llm.models}.
     *
     * <p>O padrão da plataforma ({@code archflow.llm.model}) nunca é recusado aqui: ele não pode mais ser
     * desligado (RCHFLW-254), e um "desligado" gravado antes disso derrubaria todo nó que não diz o modelo.
     */
    static java.util.Set<String> modelosDesligados(GlobalConfigControllerImpl catalog, String platformModel) {
        if (catalog == null) {
            return java.util.Set.of();
        }
        java.util.Set<String> ativos = new java.util.HashSet<>();
        catalog.activeModels().forEach(m -> ativos.add(m.id()));
        java.util.Set<String> desligados = new java.util.HashSet<>();
        catalog.getModels().forEach(m -> {
            if (m.id() != null && !ativos.contains(m.id())) {
                desligados.add(m.id());
            }
        });
        if (platformModel != null) {
            desligados.remove(platformModel.trim());
        }
        return desligados;
    }

    /**
     * Para onde uma chave governada pode ir: o endereço oficial do provider, o
     * {@code archflow.llm.base-url} e a lista {@code archflow.llm.allowed-base-urls} (URLs ou hosts,
     * separados por vírgula). Um {@code base.url}/{@code baseUrl}/{@code endpoint} de nó fora disso
     * falha antes de qualquer requisição (RCHFLW-42).
     */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.langchain4j.provider.BaseUrlPolicy llmBaseUrlPolicy(
            org.springframework.core.env.Environment env) {
        return LlmKeyBinding.baseUrlPolicy(env);
    }

    /**
     * Default de LLM da plataforma — o tier mais baixo da cadeia de herança.
     * Configurável via {@code archflow.llm.*}.
     */
    @Bean
    @ConditionalOnMissingBean(name = "platformDefaultLLMConfig")
    public br.com.archflow.model.config.ResolvedLLMConfig platformDefaultLLMConfig(
            @Value("${archflow.llm.provider:openai}") String provider,
            @Value("${archflow.llm.model:gpt-4o-mini}") String model,
            @Value("${archflow.llm.temperature:0.2}") double temperature,
            @Value("${archflow.llm.max-tokens:1024}") int maxTokens,
            @Value("${archflow.llm.timeout-ms:30000}") long timeoutMs,
            @Value("${archflow.llm.api-key:}") String apiKey,
            @Value("${archflow.llm.base-url:}") String baseUrl,
            @Value("${archflow.llm.cache-prompt:false}") boolean cachePrompt) {
        // Inline key/baseUrl go into additionalConfig — the resolver reads the key
        // from additionalConfig.apiKey (tenant key takes precedence). Keep secrets
        // out of source: set via ARCHFLOW_LLM_API_KEY / ARCHFLOW_LLM_BASE_URL.
        java.util.Map<String, Object> additional = new java.util.HashMap<>();
        if (apiKey != null && !apiKey.isBlank()) {
            additional.put("apiKey", apiKey);
        }
        if (baseUrl != null && !baseUrl.isBlank()) {
            additional.put("baseUrl", baseUrl);
        }
        return br.com.archflow.model.config.ResolvedLLMConfig.builder()
                .provider(provider)
                .model(model)
                .temperature(temperature)
                .maxTokens(maxTokens)
                .timeout(timeoutMs)
                .additionalConfig(additional)
                // Desligado por padrao. Marcar o prefixo estavel so compensa em
                // laco: a gravacao no cache custa ~1,25x a entrada e a leitura
                // ~0,1x, entao com uma unica chamada por prefixo sai 25% MAIS caro.
                // Um fluxo ou agente que chama varias vezes sobre o mesmo prompt
                // de sistema liga por no (chave `cachePrompt`); aqui e o default
                // do deployment.
                .cachePrompt(cachePrompt)
                .build();
    }

    /**
     * Mapa {@code tier → modelo}, configurável por propriedade.
     *
     * <p>{@code archflow.llm.tier.STRONG=anthropic/claude-sonnet-4},
     * {@code archflow.llm.tier.LIGHT=google/gemini-2.5-flash-lite}. Sem
     * propriedade nenhuma o mapa fica vazio e o comportamento é o anterior — a
     * cadeia de patches decide o modelo.
     *
     * <p>Deliberadamente <b>não</b> é por tenant: este bean é o default de
     * deployment. Um produto multi-tenant sobrepõe o bean com uma implementação
     * sobre o próprio storage, que é para isso que a interface tem
     * {@code tenantId}.
     */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.langchain4j.provider.TierModelResolver tierModelResolver(
            org.springframework.core.env.Environment env) {
        java.util.Map<String, String> mapa = new java.util.HashMap<>();
        for (String tier : java.util.List.of("LIGHT", "STRONG")) {
            String modelo = env.getProperty("archflow.llm.tier." + tier);
            if (modelo != null && !modelo.isBlank()) {
                mapa.put(tier, modelo.trim());
            }
        }
        return br.com.archflow.langchain4j.provider.TierModelResolver.fixed(mapa);
    }

    /**
     * Resolver de config de LLM com herança step {@literal >} agent {@literal >}
     * flow {@literal >} tenant {@literal >} tier {@literal >} platform, chave por
     * tenant e tradução de tier em modelo.
     */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.langchain4j.provider.LLMConfigResolver llmConfigResolver(
            br.com.archflow.langchain4j.provider.TenantKeyResolver tenantKeyResolver,
            br.com.archflow.langchain4j.provider.TierModelResolver tierModelResolver,
            br.com.archflow.model.config.ProviderPreferences llmProviderPreferences,
            @Value("${archflow.llm.provider-preferences.required:false}") boolean preferencesRequired,
            br.com.archflow.langchain4j.provider.BaseUrlPolicy llmBaseUrlPolicy,
            br.com.archflow.langchain4j.provider.TenantModelPolicy tenantModelPolicy) {
        return new br.com.archflow.langchain4j.provider.DefaultLLMConfigResolver(
                br.com.archflow.langchain4j.provider.LLMProviderHub.getInstance(),
                tenantKeyResolver, tierModelResolver, llmProviderPreferences, preferencesRequired,
                llmBaseUrlPolicy, tenantModelPolicy);
    }

    /**
     * Preferência de provedor enviada <b>na requisição</b> a toda chamada ao OpenRouter — agentes
     * (bloqueante e em fluxo) e o nó {@code decision} pelo {@code http-decisions}.
     *
     * <p>{@code archflow.llm.provider-preferences.zdr=true} e
     * {@code archflow.llm.provider-preferences.data-collection=deny} (env
     * {@code ARCHFLOW_LLM_PROVIDER_PREFERENCES_ZDR} / {@code …_DATA_COLLECTION}). Sem propriedade, nada
     * muda no corpo. Com {@code archflow.llm.provider-preferences.required=true}, um modelo OpenRouter
     * sem preferência <b>não é criado</b> — sem isso, o ZDR valeria só pela caixa marcada na conta.
     *
     * <p>É do deployment de propósito, como a chave: nenhum nó de fluxo desliga.
     */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.model.config.ProviderPreferences llmProviderPreferences(
            @Value("${archflow.llm.provider-preferences.zdr:}") String zdr,
            @Value("${archflow.llm.provider-preferences.data-collection:}") String dataCollection) {
        return br.com.archflow.model.config.ProviderPreferences.of(zdr, dataCollection);
    }

    // =========================================================================
    // Assist (IA síncrona — família /archflow/assist/*, ADR-0004)
    // =========================================================================

    /**
     * Jackson 2 {@link com.fasterxml.jackson.databind.ObjectMapper} bean.
     *
     * <p>Spring Boot 4 auto-configures only a Jackson 3 ({@code tools.jackson})
     * mapper, so the classic {@code com.fasterxml.jackson.databind.ObjectMapper}
     * is no longer available for injection. The codebase still serializes via
     * Jackson 2 in several places, so expose a single shared bean here instead of
     * each consumer building its own — that fixes the missing-bean error once and
     * gives every consumer one consistent configuration to evolve.
     */
    @Bean
    @ConditionalOnMissingBean
    public com.fasterxml.jackson.databind.ObjectMapper jackson2ObjectMapper() {
        return new com.fasterxml.jackson.databind.ObjectMapper();
    }

    /**
     * Confidence scorer used by the dynamic-orchestration verification path
     * (ConfidenceVoter) and available to the agent layer for escalation.
     */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.agent.confidence.ConfidenceScorer confidenceScorer() {
        return new br.com.archflow.agent.confidence.DefaultConfidenceScorer();
    }

    /**
     * Serviço de assistência por IA. Usa o {@code LLMConfigResolver} e o
     * default da plataforma para resolver o modelo padrão e diagnosticar erros.
     */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.assist.AssistService assistService(
            br.com.archflow.langchain4j.provider.LLMConfigResolver llmConfigResolver,
            br.com.archflow.model.config.ResolvedLLMConfig platformDefaultLLMConfig,
            com.fasterxml.jackson.databind.ObjectMapper objectMapper,
            org.springframework.beans.factory.ObjectProvider<br.com.archflow.api.catalog.CatalogController>
                    catalogController,
            org.springframework.beans.factory.ObjectProvider<br.com.archflow.api.flow.NodeSupport> nodeSupport,
            // RCHFLW-154: o rascunho de um fluxo com vários ramos não cabe no teto padrão de 1024 tokens.
            @Value("${archflow.assist.nl-to-flow.max-tokens:"
                    + br.com.archflow.api.assist.impl.AssistServiceImpl.NL_TO_FLOW_MAX_TOKENS_PADRAO + "}")
                    int nlToFlowMaxTokens) {
        // O catálogo executável do servidor (RCHFLW-107): o nl-to-flow sem catálogo no corpo usa este, e o
        // explain-error o descreve ao modelo em vez de deixá-lo inventar componentes.
        var catalogo = catalogController.getIfAvailable();
        var suporte = nodeSupport.getIfAvailable();
        return new br.com.archflow.api.assist.impl.AssistServiceImpl(
                llmConfigResolver, platformDefaultLLMConfig, objectMapper,
                catalogo == null || suporte == null ? null
                        : new br.com.archflow.api.assist.ServerFlowCatalog(catalogo, suporte),
                nlToFlowMaxTokens);
    }

    // =========================================================================
    // Integração VendaX Core (MCP) — agente QP
    // =========================================================================

    /**
     * Provider do MCP client HTTP do VendaX Core, por tenant. Config default via
     * properties; overrides por tenant via {@code configure()}.
     */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.mcp.vendax.VendaxMcpClientProvider vendaxMcpClientProvider(
            @Value("${archflow.vendax.mcp.base-url:}") String baseUrl,
            @Value("${archflow.vendax.mcp.service-token:}") String serviceToken) {
        return new br.com.archflow.api.mcp.vendax.VendaxMcpClientProvider(baseUrl, serviceToken);
    }

    /** Loop de tool-calling nativo server-side (motor reutilizável). */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.agent.mcp.McpAgentRunner mcpAgentRunner(
            br.com.archflow.langchain4j.provider.LLMConfigResolver llmConfigResolver,
            br.com.archflow.model.config.ResolvedLLMConfig platformDefaultLLMConfig,
            br.com.archflow.agent.metrics.MetricsCollector metricsCollector,
            br.com.archflow.api.agent.mcp.McpAgentStateStore mcpAgentStateStore,
            @Value("${archflow.agent.tool-catalog.warn-tokens:4000}") int catalogWarnTokens,
            @Value("${archflow.llm.custo-da-geracao.prazo:PT2S}") java.time.Duration prazoDoCusto,
            br.com.archflow.api.usage.RegistroDeUso registroDeUso) {
        // Mesmo coletor do engine e do ObservabilityService: latência e taxa de
        // falha por tool aparecem junto das métricas de fluxo, não num silo.
        //
        // CUSTO QUE FALTOU (VEN-1044): um turno do OpenRouter sem usage.cost deixa o total da
        // execução desconhecido. A consulta pela geração o busca, correndo junto com o laço; no fim,
        // o laço espera no máximo `prazo` pelas que ainda estão em voo. PT0S desliga.
        br.com.archflow.api.agent.mcp.CustoDaGeracao custoDaGeracao =
                prazoDoCusto == null || prazoDoCusto.isZero() || prazoDoCusto.isNegative()
                        ? null : br.com.archflow.api.agent.mcp.CustoDaGeracao.openRouter(prazoDoCusto);
        var runner = new br.com.archflow.api.agent.mcp.McpAgentRunner(
                llmConfigResolver, platformDefaultLLMConfig, metricsCollector, catalogWarnTokens,
                mcpAgentStateStore, custoDaGeracao, prazoDoCusto);
        // O consumo de toda execução do laço fica medido por tenant (RCHFLW-75) — invoke, VendaX,
        // playground e os nós de agente dos fluxos.
        runner.setRegistroDeUso(registroDeUso);
        return runner;
    }

    /** Referência sob a qual a configuração legada do VendaX é semeada. */
    private static final String VENDAX_SERVER_REF = "vendax";

    /**
     * O host de MCP que os nós de fluxo encontram no contexto de execução.
     *
     * <p>Sem este bean o {@code McpAgentComponent} existe no catálogo, aparece no designer e
     * <b>falha ao executar</b> dizendo que não há host — foi exatamente o estado em que ficou
     * enquanto cada agente era construído por caminho próprio em vez de virar fluxo.</p>
     *
     * <p>Os servidores vêm de {@code archflow.mcp.servers.<ref>.base-url|service-token}, e o nó os
     * escolhe por referência ({@code server: "vendax"}). Endereço e credencial ficam fora do
     * documento do fluxo — que é versionado e visível no designer — e é o que permite o mesmo
     * documento rodar aqui e num agente local: cada lado fornece o seu host.</p>
     *
     * <p>A chave antiga {@code archflow.vendax.mcp.*} continua valendo, semeada sob
     * {@code ref = "vendax"}: instalação existente ganha o host sem editar configuração.</p>
     */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.agent.mcp.McpAgentHost mcpAgentHost(
            br.com.archflow.api.agent.mcp.McpAgentRunner mcpAgentRunner,
            org.springframework.core.env.Environment environment,
            @Value("${archflow.mcp.default-server:}") String defaultServer,
            @Value("${archflow.vendax.mcp.base-url:}") String legadoBaseUrl,
            @Value("${archflow.vendax.mcp.service-token:}") String legadoToken) {

        java.util.Map<String, br.com.archflow.api.agent.mcp.ConfiguredMcpAgentHost.Server> servers =
                new java.util.LinkedHashMap<>();

        org.springframework.boot.context.properties.bind.Bindable<
                java.util.Map<String, java.util.Map<String, String>>> tipo =
                org.springframework.boot.context.properties.bind.Bindable.of(
                        org.springframework.core.ResolvableType.forClassWithGenerics(
                                java.util.Map.class,
                                org.springframework.core.ResolvableType.forClass(String.class),
                                org.springframework.core.ResolvableType.forClassWithGenerics(
                                        java.util.Map.class, String.class, String.class)));

        java.util.Map<String, java.util.Map<String, String>> declarados =
                org.springframework.boot.context.properties.bind.Binder.get(environment)
                        .bind("archflow.mcp.servers", tipo)
                        .orElseGet(java.util.Map::of);

        declarados.forEach((ref, props) -> {
            String baseUrl = props.get("base-url");
            if (baseUrl != null && !baseUrl.isBlank()) {
                servers.put(ref, new br.com.archflow.api.agent.mcp.ConfiguredMcpAgentHost.Server(
                        baseUrl, props.get("service-token")));
            }
        });

        if (!servers.containsKey(VENDAX_SERVER_REF)
                && legadoBaseUrl != null && !legadoBaseUrl.isBlank()) {
            servers.put(VENDAX_SERVER_REF,
                    new br.com.archflow.api.agent.mcp.ConfiguredMcpAgentHost.Server(
                            legadoBaseUrl, legadoToken));
        }

        if (servers.isEmpty()) {
            // Não é erro de inicialização: uma instalação pode não usar MCP. Mas precisa ficar
            // visível, porque o sintoma chega tarde — na execução do primeiro fluxo com o nó.
            log.warn("MCP host: nenhum servidor configurado. Fluxos com nó 'mcp-agent' vão falhar "
                    + "na execução. Configure archflow.mcp.servers.<ref>.base-url");
        } else {
            log.info("MCP host: {} servidor(es) configurado(s): {}", servers.size(), servers.keySet());
        }

        return new br.com.archflow.api.agent.mcp.ConfiguredMcpAgentHost(
                mcpAgentRunner, servers,
                defaultServer == null || defaultServer.isBlank() ? null : defaultServer);
    }

    /**
     * Store dos laços de tool-calling suspensos aguardando decisão humana.
     *
     * <p>Em memória por default (dev). O durável vive em
     * {@link JdbcPersistenceConfiguration} — e importa que seja o durável:
     * suspender um laço num store volátil dá uma pausa que não sobrevive a
     * restart, que é justamente o único motivo de suspender.
     */
    @Bean
    @ConditionalOnMissingBean
    @ConditionalOnProperty(name = JDBC_ENABLED, havingValue = "false", matchIfMissing = true)
    public br.com.archflow.api.agent.mcp.McpAgentStateStore mcpAgentStateStore() {
        return new br.com.archflow.api.agent.mcp.InMemoryMcpAgentStateStore();
    }

    /** Agente QP: orquestra as tools do VendaX Core sobre o loop nativo. */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.agent.qp.QpAgentService qpAgentService(
            br.com.archflow.api.agent.mcp.McpAgentRunner mcpAgentRunner,
            br.com.archflow.api.mcp.vendax.VendaxMcpClientProvider vendaxMcpClientProvider) {
        return new br.com.archflow.api.agent.qp.QpAgentService(mcpAgentRunner, vendaxMcpClientProvider);
    }

    /** Caminho de volta ao VendaX Core: resultado assinado do agente. */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.agent.vendax.VendaxResultSender vendaxResultSender(
            @Value("${archflow.vendax.core.base-url:}") String coreBaseUrl,
            @Value("${archflow.vendax.core.result-secret:}") String resultSecret) {
        return new br.com.archflow.api.agent.vendax.VendaxResultSender(coreBaseUrl, resultSecret);
    }

    /** Executor I/O-bound com virtual threads e fila limitada: saturação é explícita, não vazamento. */
    @Bean(destroyMethod = "shutdown")
    @ConditionalOnMissingBean(name = "vendaxAgentExecutor")
    public java.util.concurrent.ThreadPoolExecutor vendaxAgentExecutor(
            @Value("${archflow.vendax.agent.max-concurrency:32}") int maxConcurrency,
            @Value("${archflow.vendax.agent.queue-capacity:256}") int queueCapacity) {
        if (maxConcurrency <= 0 || queueCapacity <= 0) {
            throw new IllegalArgumentException("max-concurrency e queue-capacity devem ser positivos");
        }
        return new java.util.concurrent.ThreadPoolExecutor(
                maxConcurrency, maxConcurrency, 0L, java.util.concurrent.TimeUnit.MILLISECONDS,
                new java.util.concurrent.ArrayBlockingQueue<>(queueCapacity),
                Thread.ofVirtual().name("vendax-agent-", 0).factory(),
                new java.util.concurrent.ThreadPoolExecutor.AbortPolicy());
    }

    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.agent.vendax.VendaxAgentMetrics vendaxAgentMetrics(
            io.micrometer.core.instrument.MeterRegistry meterRegistry,
            java.util.concurrent.ThreadPoolExecutor vendaxAgentExecutor) {
        return new br.com.archflow.api.agent.vendax.VendaxAgentMetrics(
                meterRegistry, vendaxAgentExecutor);
    }

    @Bean(name = "vendaxAgent")
    @ConditionalOnMissingBean(name = "vendaxAgent")
    public org.springframework.boot.health.contributor.HealthIndicator vendaxAgentHealthIndicator(
            java.util.concurrent.ThreadPoolExecutor vendaxAgentExecutor) {
        return new br.com.archflow.api.agent.vendax.VendaxAgentHealthIndicator(vendaxAgentExecutor);
    }

    /**
     * Executa o documento de fluxo que veio no invoke — o caminho genérico, sem nome de agente.
     *
     * <p>O {@code FlowEngine} entra por {@code ObjectProvider}: o grafo dele passa por
     * {@code FlowRepository → WorkflowDeserializer → FlowStepFactory}, e a resolução tardia é o que
     * mantém o ciclo aberto no perfil JDBC.</p>
     */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.agent.vendax.AgentFlowRunner agentFlowRunner(
            br.com.archflow.api.flow.WorkflowDeserializer workflowDeserializer,
            org.springframework.beans.factory.ObjectProvider<br.com.archflow.engine.api.FlowEngine> flowEngine,
            br.com.archflow.engine.persistence.FlowRepository flowRepository,
            br.com.archflow.api.agent.mcp.McpAgentHost mcpAgentHost,
            br.com.archflow.agent.metrics.MetricsCollector metricsCollector,
            br.com.archflow.api.usage.RegistroDeUso registroDeUso,
            @Value("${archflow.flow.strict-conditions:false}") boolean strictConditions) {
        // O motor reservado não é um bean: com dois FlowEngine no contexto, quem injeta o motor ficaria
        // ambíguo, e pegar este por engano faria uma execução comum sumir sem registro.
        return new br.com.archflow.api.agent.vendax.AgentFlowRunner(
                workflowDeserializer, flowEngine, flowRepository, mcpAgentHost,
                br.com.archflow.api.flow.FlowEngineFactory.createReservado(metricsCollector,
                        new br.com.archflow.api.usage.RegistroDeUsoListener(registroDeUso),
                        16, 3_600_000L, 8, strictConditions));
    }

    /**
     * Preço por modelo, em centavos por milhão de tokens — ver {@code TabelaDePrecos}.
     *
     * <p>Vazia por padrão: sem preço declarado, o result leva tokens e custo nulo. Inventar um
     * preço padrão faria o teto do tenant contar um número que ninguém decidiu.</p>
     */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.agent.mcp.TabelaDePrecos tabelaDePrecos(
            org.springframework.core.env.Environment environment,
            @Value("${archflow.llm.precos-texto:}") String precosEmTexto) {
        var tipo = org.springframework.core.ResolvableType.forClassWithGenerics(java.util.Map.class,
                org.springframework.core.ResolvableType.forClass(String.class),
                org.springframework.core.ResolvableType.forClassWithGenerics(
                        java.util.Map.class, String.class, String.class));
        // A variável ARCHFLOW_LLM_PRECOS — a forma em texto, lida por precos-texto — é, pelo relaxed
        // binding, TAMBÉM a propriedade archflow.llm.precos. Sem tolerar o erro de conversão, o
        // binder tentava fazer um mapa do texto e derrubava a subida para qualquer valor: foi o que
        // tirou o archflow do ar em produção de 17 a 21/09/2026. O único erro possível aqui é esse
        // (texto onde se espera mapa); o texto em si não se perde, porque é lido por precos-texto.
        java.util.Map<String, java.util.Map<String, String>> config =
                org.springframework.boot.context.properties.bind.Binder.get(environment)
                        .bind("archflow.llm.precos",
                                org.springframework.boot.context.properties.bind.Bindable
                                        .<java.util.Map<String, java.util.Map<String, String>>>of(tipo),
                                new org.springframework.boot.context.properties.bind.handler
                                        .IgnoreErrorsBindHandler())
                        .orElse(java.util.Map.of());
        var leitura = br.com.archflow.api.agent.mcp.TabelaDePrecos.doTexto(precosEmTexto);
        if (!leitura.ignorados().isEmpty()) {
            // Um erro de digitação aqui apagaria o preço, e o custo sairia nulo sem aviso — fora do
            // teto do tenant. Melhor gritar na subida.
            org.slf4j.LoggerFactory.getLogger(ArchflowBeanConfiguration.class).warn(
                    "archflow.llm.precos-texto: entradas ignoradas (formato modelo=entrada,saida): {}",
                    leitura.ignorados());
        }
        var tabela = br.com.archflow.api.agent.mcp.TabelaDePrecos.daConfiguracao(config)
                .com(leitura.tabela());
        org.slf4j.LoggerFactory.getLogger(ArchflowBeanConfiguration.class).info(
                "Preços de modelo (centavos de real por milhão de tokens) declarados para: {}",
                tabela.modelos().isEmpty() ? "nenhum — o custo sairá nulo" : tabela.modelos());
        return tabela;
    }

    /**
     * Onde o consumo medido fica, quando não há banco: em memória, some no restart. Com
     * {@code archflow.persistence.jdbc.enabled=true} o {@code JdbcPersistenceConfiguration} põe o
     * durável no lugar.
     */
    @Bean
    @ConditionalOnMissingBean
    @ConditionalOnProperty(name = JDBC_ENABLED, havingValue = "false", matchIfMissing = true)
    public br.com.archflow.api.usage.RepositorioDeUso repositorioDeUso() {
        return new br.com.archflow.api.usage.InMemoryRepositorioDeUso();
    }

    /**
     * O consumo de modelo medido por tenant (RCHFLW-75): o que o detalhe da execução e as telas de
     * uso mostram. O custo é o da mesma {@code TabelaDePrecos} do VendaX.
     */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.usage.RegistroDeUso registroDeUso(
            br.com.archflow.api.usage.RepositorioDeUso repositorioDeUso,
            br.com.archflow.api.agent.mcp.TabelaDePrecos tabelaDePrecos) {
        return new br.com.archflow.api.usage.RegistroDeUso(repositorioDeUso, tabelaDePrecos);
    }

    /** Roteia o invoke do Core: fluxo quando a definição traz um, senão o caminho por nome. */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.agent.vendax.VendaxAgentDispatcher vendaxAgentDispatcher(
            br.com.archflow.api.agent.qp.QpAgentService qpAgentService,
            br.com.archflow.api.agent.mcp.McpAgentRunner mcpAgentRunner,
            br.com.archflow.api.mcp.vendax.VendaxMcpClientProvider vendaxMcpClientProvider,
            br.com.archflow.api.agent.vendax.VendaxResultSender vendaxResultSender,
            java.util.concurrent.ExecutorService vendaxAgentExecutor,
            br.com.archflow.api.agent.vendax.VendaxAgentMetrics vendaxAgentMetrics,
            br.com.archflow.api.agent.vendax.AgentFlowRunner agentFlowRunner,
            br.com.archflow.api.agent.mcp.TabelaDePrecos tabelaDePrecos,
            br.com.archflow.api.agent.stream.ExecucoesEmAndamento execucoesEmAndamento,
            @Value("${archflow.vendax.agent.prazo-interativo:PT20S}") java.time.Duration prazoInterativo,
            @Value("${archflow.vendax.agent.prazo-roteiro-cpa:}") String prazoDoRoteiroCpa) {
        var dispatcher = new br.com.archflow.api.agent.vendax.VendaxAgentDispatcher(
                qpAgentService, mcpAgentRunner, vendaxMcpClientProvider,
                vendaxResultSender, vendaxAgentExecutor, vendaxAgentMetrics, agentFlowRunner);
        dispatcher.setPrecos(tabelaDePrecos);
        dispatcher.setExecucoes(execucoesEmAndamento);
        dispatcher.setPrazoInterativo(prazoInterativo);
        if (prazoDoRoteiroCpa != null && !prazoDoRoteiroCpa.isBlank()) {
            dispatcher.setPrazoDoRoteiro(java.time.Duration.parse(prazoDoRoteiroCpa.trim()));
        }
        return dispatcher;
    }

    // ── Invocação com resposta em fluxo ─────────────────────────────

    /** Os sistemas com chave própria na rota em fluxo (o Core segue com a invoke-key). */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.agent.stream.SistemasChamadores sistemasChamadores(
            @Value("${archflow.invoke.systems:}") String sistemas,
            @Value("${archflow.vendax.invoke-key:}") String chaveComum) {
        return br.com.archflow.api.agent.stream.SistemasChamadores.doTexto(sistemas, chaveComum);
    }

    /** As execuções em andamento desta réplica: cancelamento por chave e 409 em andamento. */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.agent.stream.ExecucoesEmAndamento execucoesEmAndamento() {
        return new br.com.archflow.api.agent.stream.ExecucoesEmAndamento();
    }

    /** Guarda em memória do resultado de uma chave terminada; a validade é configurável. */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.api.agent.stream.ResultadoGuardado resultadoGuardado(
            @Value("${archflow.agent.stream.result-ttl:PT10M}") java.time.Duration validade) {
        return new br.com.archflow.api.agent.stream.ResultadoGuardadoEmMemoria(validade);
    }

    @Bean
    @ConditionalOnMissingBean
    @org.springframework.boot.autoconfigure.condition.ConditionalOnProperty(
            name = "archflow.agent.stream.enabled", havingValue = "true", matchIfMissing = true)
    public br.com.archflow.api.agent.stream.InvocacaoEmFluxo invocacaoEmFluxo(
            br.com.archflow.api.agent.vendax.VendaxAgentDispatcher dispatcher,
            br.com.archflow.api.agent.stream.ExecucoesEmAndamento execucoes,
            br.com.archflow.api.agent.stream.ResultadoGuardado guardado,
            @Value("${archflow.agent.stream.max-concurrent:50}") int maxConcorrentes,
            @Value("${archflow.agent.stream.heartbeat:PT15S}") java.time.Duration batimento,
            @Value("${archflow.agent.stream.retry-after-seconds:5}") int retryAfter) {
        return new br.com.archflow.api.agent.stream.InvocacaoEmFluxo(dispatcher, execucoes,
                guardado, maxConcorrentes, batimento, retryAfter);
    }

    // ── Decisões tipadas ────────────────────────────────────────────

    /**
     * Os provedores do nó {@code decision}: os embutidos (HTTP genérico e regras), os que o
     * classpath declara por SPI, o LLM da plataforma como classificador de reserva e os modelos de
     * decisão da langchain4j (TypeSafe/OpenRouter e a Decisions API da OpenAI).
     */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.decision.DecisionProviders decisionProviders(
            br.com.archflow.langchain4j.provider.LLMConfigResolver llmConfigResolver,
            br.com.archflow.model.config.ResolvedLLMConfig platformDefaultLLMConfig,
            br.com.archflow.model.config.ProviderPreferences llmProviderPreferences,
            @Value("${archflow.llm.provider-preferences.required:false}") boolean preferencesRequired,
            br.com.archflow.langchain4j.provider.BaseUrlPolicy llmBaseUrlPolicy,
            br.com.archflow.langchain4j.provider.TenantModelPolicy tenantModelPolicy) {
        return br.com.archflow.decision.DecisionProviders.withDefaults()
                // Substitui o embutido (mesmo id) pelo que leva a preferencia de provedor. Os dois
                // que aceitam destino nas opcoes do no passam pela guarda de host (RCHFLW-42) e pelos
                // modelos permitidos do tenant (RCHFLW-79) - o `llm` ja passa pelo resolver.
                .register(new br.com.archflow.api.decision.DecisionEndpointGuard(
                        new br.com.archflow.decision.HttpDecisionProvider(
                                llmProviderPreferences, preferencesRequired), llmBaseUrlPolicy,
                        tenantModelPolicy))
                .register(new br.com.archflow.api.decision.LlmDecisionProvider(
                        llmConfigResolver, platformDefaultLLMConfig))
                .register(new br.com.archflow.api.decision.DecisionEndpointGuard(
                        new br.com.archflow.api.decision.LangChain4jDecisionProvider(
                                llmProviderPreferences, preferencesRequired), llmBaseUrlPolicy,
                        tenantModelPolicy));
    }

    /**
     * A chave de um provedor de decisão, nunca do documento do fluxo: a do tenant, depois
     * {@code archflow.decision.keys.<ref>} (env {@code ARCHFLOW_DECISION_KEYS_<REF>}), depois a chave
     * de LLM da plataforma para aquele provider.
     *
     * <p>A ordem importa desde que o resolver de chaves ganhou fallback de plataforma: chamá-lo inteiro
     * primeiro faria a chave de LLM da plataforma passar na frente da chave de decisão que o operador
     * cadastrou de propósito. Com um resolver de produto (sem essa separação), vale o comportamento
     * anterior: resolver, depois {@code archflow.decision.keys.<ref>}.
     */
    @Bean
    @ConditionalOnMissingBean
    public br.com.archflow.decision.DecisionKeys decisionKeys(
            br.com.archflow.langchain4j.provider.TenantKeyResolver tenantKeyResolver,
            org.springframework.core.env.Environment env) {
        return (tenantId, ref) -> {
            boolean doDeployment =
                    tenantKeyResolver instanceof br.com.archflow.langchain4j.provider.PropertyTenantKeyResolver;
            var doTenant = doDeployment
                    ? ((br.com.archflow.langchain4j.provider.PropertyTenantKeyResolver) tenantKeyResolver)
                            .resolveTenantKey(tenantId, ref)
                    : tenantKeyResolver.resolveApiKey(tenantId, ref);
            if (doTenant.isPresent() && !doTenant.get().isBlank()) {
                return doTenant;
            }
            String daPlataforma = env.getProperty("archflow.decision.keys." + ref);
            if (daPlataforma != null && !daPlataforma.isBlank()) {
                return java.util.Optional.of(daPlataforma);
            }
            return doDeployment
                    ? ((br.com.archflow.langchain4j.provider.PropertyTenantKeyResolver) tenantKeyResolver)
                            .resolvePlatformKey(ref)
                    : java.util.Optional.empty();
        };
    }
}
