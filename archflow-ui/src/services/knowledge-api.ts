import { api, authFetch, ApiError } from './api'
import { mensagemDoCorpoDeErro } from '../lib/errorMessage'

export interface KnowledgeBase {
    id: string
    tenantId: string
    workspaceId: string | null
    name: string
    createdAt: string
}

export interface StoredFile {
    id: string
    originalName: string
    contentType: string
    size: number
    createdAt: string
}

export interface KnowledgeDocument {
    id: string
    knowledgeBaseId: string
    fileId: string
    status: 'QUEUED' | 'PROCESSING' | 'READY' | 'FAILED'
    chunkCount: number
    error: string | null
    createdAt: string
    updatedAt: string
}

export interface Job {
    id: string
    status: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED'
    progress: number
    message: string | null
    error: string | null
}

export interface IndexVersion {
    id: string
    baseId: string
    basedOnVersionId: string | null
    status: 'BUILDING' | 'ACTIVE' | 'INACTIVE'
    createdAt: string
    activatedAt: string | null
}

export interface SearchHit {
    chunkId: string
    documentId: string
    content: string
    score: number
}

/**
 * O que o envio fez. A deduplicação é por conteúdo na base: o mesmo conteúdo devolve o documento
 * que já existe (ALREADY_PRESENT) ou, se a indexação dele falhou ou foi cancelada, reprocessa esse
 * documento (REPROCESSING). Só QUEUED é um documento novo.
 */
/** Um trecho indexado de um documento (`DocumentChunk`): o texto e a posição no original. */
export interface DocumentChunk {
    id: string
    documentId: string
    position: number
    content: string
    startOffset: number
    endOffset: number
}

export type IngestionOutcome = 'QUEUED' | 'ALREADY_PRESENT' | 'REPROCESSING'

export interface IngestionSubmission {
    document: KnowledgeDocument
    job: Job
    outcome: IngestionOutcome
}

export const knowledgeApi = {
    listBases: () => api.get<KnowledgeBase[]>('/knowledge-bases'),
    createBase: (name: string, workspaceId?: string) =>
        api.post<KnowledgeBase>('/knowledge-bases', { name, workspaceId }),
    listDocuments: (baseId: string) =>
        api.get<KnowledgeDocument[]>(`/knowledge-bases/${encodeURIComponent(baseId)}/documents`),
    getFile: (fileId: string) =>
        api.get<StoredFile>(`/files/${encodeURIComponent(fileId)}`),
    upload: async (file: File, workspaceId?: string): Promise<StoredFile> => {
        const form = new FormData()
        form.append('file', file)
        if (workspaceId) form.append('workspaceId', workspaceId)
        const response = await authFetch('/api/files', { method: 'POST', body: form })
        if (!response.ok) {
            // Como o request() do api.ts: a frase do corpo de erro, não o JSON cru no toast.
            const body = await response.text().catch(() => '')
            throw new ApiError(response.status,
                mensagemDoCorpoDeErro(body, response.statusText || `HTTP ${response.status}`), body)
        }
        return response.json()
    },
    ingest: (baseId: string, fileId: string) =>
        api.post<IngestionSubmission>(
            `/knowledge-bases/${encodeURIComponent(baseId)}/documents`,
            { fileId },
        ),
    getJob: (jobId: string) => api.get<Job>(`/jobs/${encodeURIComponent(jobId)}`),
    /** Os trechos que a ingestão gerou para o documento — o que a busca pode devolver dele (RCHFLW-220). */
    chunks: (documentId: string) =>
        api.get<DocumentChunk[]>(`/knowledge-bases/documents/${encodeURIComponent(documentId)}/chunks`),
    search: (baseId: string, query: string, versionId?: string, limit = 8) =>
        api.post<SearchHit[]>(`/knowledge-bases/${encodeURIComponent(baseId)}/search`, {
            query,
            versionId,
            limit,
            minScore: 0,
        }),
    versions: (baseId: string) =>
        api.get<IndexVersion[]>(
            `/knowledge-bases/${encodeURIComponent(baseId)}/index/versions`,
        ),
    rollback: (baseId: string, versionId: string) =>
        api.put<IndexVersion>(
            `/knowledge-bases/${encodeURIComponent(baseId)}/index/active`,
            { versionId },
        ),
}
