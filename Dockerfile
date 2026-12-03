# ---- Stage 1: Build backend ----
FROM maven:3.9-eclipse-temurin-25 AS backend-build

WORKDIR /app

# Copy pom files first for dependency caching
COPY pom.xml .
COPY archflow-model/pom.xml archflow-model/
COPY archflow-core/pom.xml archflow-core/
COPY archflow-api/pom.xml archflow-api/
COPY archflow-agent/pom.xml archflow-agent/
COPY archflow-security/pom.xml archflow-security/
COPY archflow-observability/pom.xml archflow-observability/
COPY archflow-templates/pom.xml archflow-templates/
COPY archflow-conversation/pom.xml archflow-conversation/
COPY archflow-marketplace/pom.xml archflow-marketplace/
COPY archflow-workflow-tool/pom.xml archflow-workflow-tool/
COPY archflow-performance/pom.xml archflow-performance/
COPY archflow-plugin-api/pom.xml archflow-plugin-api/
COPY archflow-plugin-loader/pom.xml archflow-plugin-loader/
COPY archflow-langchain4j/pom.xml archflow-langchain4j/
COPY archflow-langchain4j/archflow-langchain4j-core/pom.xml archflow-langchain4j/archflow-langchain4j-core/
COPY archflow-langchain4j/archflow-langchain4j-openai/pom.xml archflow-langchain4j/archflow-langchain4j-openai/
COPY archflow-langchain4j/archflow-langchain4j-anthropic/pom.xml archflow-langchain4j/archflow-langchain4j-anthropic/
COPY archflow-langchain4j/archflow-langchain4j-provider-hub/pom.xml archflow-langchain4j/archflow-langchain4j-provider-hub/
COPY archflow-langchain4j/archflow-langchain4j-memory-redis/pom.xml archflow-langchain4j/archflow-langchain4j-memory-redis/
COPY archflow-langchain4j/archflow-langchain4j-memory-jdbc/pom.xml archflow-langchain4j/archflow-langchain4j-memory-jdbc/
COPY archflow-langchain4j/archflow-langchain4j-chain-rag/pom.xml archflow-langchain4j/archflow-langchain4j-chain-rag/
COPY archflow-langchain4j/archflow-langchain4j-embedding-openai/pom.xml archflow-langchain4j/archflow-langchain4j-embedding-openai/
COPY archflow-langchain4j/archflow-langchain4j-embedding-local/pom.xml archflow-langchain4j/archflow-langchain4j-embedding-local/
COPY archflow-langchain4j/archflow-langchain4j-vectorstore-redis/pom.xml archflow-langchain4j/archflow-langchain4j-vectorstore-redis/
COPY archflow-langchain4j/archflow-langchain4j-vectorstore-pgvector/pom.xml archflow-langchain4j/archflow-langchain4j-vectorstore-pgvector/
COPY archflow-langchain4j/archflow-langchain4j-vectorstore-pinecone/pom.xml archflow-langchain4j/archflow-langchain4j-vectorstore-pinecone/
COPY archflow-langchain4j/archflow-langchain4j-mcp/pom.xml archflow-langchain4j/archflow-langchain4j-mcp/

# Download dependencies (cached layer)
RUN mvn dependency:go-offline -B || true

# Copy source and build
COPY . .
RUN mvn clean package -DskipTests -B

# ---- Stage 2: Build frontend ----
FROM node:18-alpine AS frontend-build

# archflow-ui é um projeto pnpm: existe apenas pnpm-lock.yaml, NÃO há
# package-lock.json. `npm ci` falha aqui ("lock file not found"), por isso o
# build usa pnpm — a mesma combinação (pnpm 9 + Node 18) do job `frontend`
# em .github/workflows/ci.yml.
RUN corepack enable && corepack prepare pnpm@9 --activate

WORKDIR /app

# Manifesto + lockfile primeiro, para cachear a camada de dependências.
COPY archflow-ui/package.json archflow-ui/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY archflow-ui/ .
# Versão e commit que a barra lateral mostra (QA8 RCHFLW-256: era "v1.0" fixo). O release passa a tag; o
# build da main passa só o commit.
ARG ARCHFLOW_VERSION=
ARG GIT_REVISION=
ENV ARCHFLOW_VERSION=${ARCHFLOW_VERSION} GIT_REVISION=${GIT_REVISION}
# Mais heap para o Node: com o limite padrão (~2 GB no Node 18) o vite build já estourou
# memória uma vez no CI (heap out of memory, exit 134 — RCHFLW-19).
ENV NODE_OPTIONS=--max-old-space-size=4096
# `build:all` = `tsc -b` + o MESMO `vite build` do SPA (dist-app/, inalterado) + o web-component
# `vite build --mode component` (dist/archflow-designer.{js,css,umd.cjs}). O trecho de
# Publicar › Incorporar aponta para <origem>/archflow-designer.js; só com `pnpm run build` esse
# arquivo nunca existia na imagem e o embed dava 404 (RCHFLW-87).
RUN pnpm run build:all

# ---- Stage 3: Runtime ----
FROM eclipse-temurin:25-jre-alpine

RUN addgroup -S archflow && adduser -S archflow -G archflow

WORKDIR /app

# Copy backend artifact (adjust path to your Spring Boot jar)
COPY --from=backend-build /app/archflow-api/target/*.jar app.jar

# Copy frontend build (SPA) to serve as static files
COPY --from=frontend-build /app/dist-app/ /app/static/

# Web-component <archflow-designer> na RAIZ do estático, ao lado do SPA: é a URL que o trecho de
# Publicar › Incorporar usa (`${origin}/archflow-designer.js`, PublishModal.tsx) e de onde o
# /demo.html o importa. Bundle ES autocontido (sem chunks, `process.env.NODE_ENV` já trocado no
# vite.config — o navegador não tem `process`; CSS do Mantine embutido no shadow root), mais o CSS
# do xyflow extraído no build (para quem quiser estilizar fora do shadow root).
# Só esses dois arquivos: dist/ também recebe uma cópia de public/ (o vite copia publicDir no modo
# lib), que não deve sobrescrever o que veio de dist-app/. O CORS desses caminhos (embed noutra
# origem) é liberado para archflow.cors.allowed-origins em WebMvcConfiguration.EMBED_BUNDLE_PATHS.
COPY --from=frontend-build /app/dist/archflow-designer.js /app/dist/archflow-designer.css /app/static/

RUN chown -R archflow:archflow /app
USER archflow

EXPOSE 16080

# O commit de que esta imagem foi construída (build-and-push.yml passa o sha). Vai para
# GET /actuator/info como build.revision — é como se confere, de fora, o que está no ar.
ARG GIT_REVISION=unknown
ENV ARCHFLOW_BUILD_REVISION=${GIT_REVISION}

ENV JAVA_OPTS="-Xmx512m -Xms256m"

# spring.web.resources.static-locations: nome atual da propriedade
# (spring.resources.* é o nome legado do Boot 1/2 e é ignorado no Boot 3+)
ENTRYPOINT ["sh", "-c", "java $JAVA_OPTS -jar app.jar --spring.web.resources.static-locations=file:/app/static/"]
