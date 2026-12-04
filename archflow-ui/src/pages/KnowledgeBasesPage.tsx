import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
    ActionIcon, Alert, Badge, Button, Divider, FileButton, Grid, Group, Modal,
    Paper, SimpleGrid, Skeleton, Stack, Tabs, Text,
    TextInput, Tooltip, UnstyledButton,
} from '@mantine/core'
import { notifications } from '@mantine/notifications'
import {
    IconAlertCircle, IconBook2, IconBooks, IconCloudUpload, IconDatabase, IconDatabaseSearch,
    IconFileText, IconHistory, IconPlus, IconPuzzle, IconRefresh, IconSearch,
} from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import i18n from 'i18next'
import { PageHeader } from '../components/PageHeader'
import { SectionCard } from '../components/SectionCard'
import { StatCard } from '../components/admin/StatCard'
import EmptyState from '../components/EmptyState'
import {
    VxTable, colunaAcoes, colunaApagada, colunaDupla, colunaStatus, type Registro, type VxColumn,
} from '../components/VTable'
import { confirmAction } from '../lib/confirm'
import { usePermissions } from '../lib/permissions'
import { PermissionTooltip } from '../components/PermissionTooltip'
import {
    knowledgeApi,
    type IndexVersion,
    type Job,
    type KnowledgeBase,
    type DocumentChunk,
    type KnowledgeDocument,
    type SearchHit,
    type StoredFile,
} from '../services/knowledge-api'

const statusColor = (status: string) => ({
    READY: 'green', SUCCEEDED: 'green', ACTIVE: 'green',
    PROCESSING: 'blue', RUNNING: 'blue',
    QUEUED: 'yellow', BUILDING: 'yellow',
    FAILED: 'red', CANCELLED: 'gray', INACTIVE: 'gray',
    // Indexado, mas fora da versão ativa do índice (depois de restaurar uma anterior): a busca não o
    // alcança, e o reenvio o reindexa (RCHFLW-157).
    NOT_IN_ACTIVE_INDEX: 'orange',
}[status] ?? 'gray')

// No idioma da interface, não no do navegador: com a tela em inglês as datas saíam "2 de dez. de 2026" (QA8
// RCHFLW-254).
export const formatDate = (value: string | null, locale: string | undefined = i18n.resolvedLanguage ?? i18n.language) =>
    value ? new Intl.DateTimeFormat(locale || undefined, { dateStyle: 'medium', timeStyle: 'short' })
        .format(new Date(value)) : '—'

const formatBytes = (value?: number) => {
    if (value == null) return '—'
    if (value < 1024) return `${value} B`
    if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`
    return `${(value / 1024 ** 2).toFixed(1)} MB`
}

export default function KnowledgeBasesPage() {
    const { t } = useTranslation()
    // Criar base, enviar arquivo (upload + ingestão) e trocar a versão ativa do índice são escritas que o
    // servidor exige workflow:update (QA2 RCHFLW-158). A busca é um POST que só lê: segue para todos.
    const canUpdate = usePermissions()('workflow:update')
    const missing = canUpdate ? null : 'workflow:update' as const
    const [bases, setBases] = useState<KnowledgeBase[]>([])
    // A base aberta fica na URL (QA8 KN-13): F5 ou Voltar no meio de uma indexação reabriam a primeira base da lista.
    const [searchParams, setSearchParams] = useSearchParams()
    const [selectedId, setSelectedId] = useState<string | null>(() => searchParams.get('base'))
    const selectedRef = useRef<string | null>(selectedId)
    selectedRef.current = selectedId
    useEffect(() => {
        if (!selectedId || searchParams.get('base') === selectedId) return
        const next = new URLSearchParams(searchParams)
        next.set('base', selectedId)
        setSearchParams(next, { replace: true })
    }, [selectedId, searchParams, setSearchParams])
    const [documents, setDocuments] = useState<KnowledgeDocument[]>([])
    const [files, setFiles] = useState<Record<string, StoredFile>>({})
    const [versions, setVersions] = useState<IndexVersion[]>([])
    const [jobs, setJobs] = useState<Record<string, Job>>({})
    const [documentJobs, setDocumentJobs] = useState<Record<string, string>>({})
    const [hits, setHits] = useState<SearchHit[]>([])
    const [query, setQuery] = useState('')
    const [searchVersion, setSearchVersion] = useState<string | undefined>()
    const [loading, setLoading] = useState(true)
    const [detailLoading, setDetailLoading] = useState(false)
    const [uploading, setUploading] = useState(false)
    const [searching, setSearching] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [createOpen, setCreateOpen] = useState(false)
    // Base criada, o foco não volta ao "Nova base" (RCHFLW-270): com nome + Enter, Enter, o 2º Enter caía no botão e
    // reabria o diálogo vazio. Cancelar (botão, Esc, clique fora) devolve o foco como sempre. Volta a valer só junto
    // com a próxima abertura — ligar com o diálogo fechado faria o Mantine devolver o foco naquela hora.
    const [returnFocusOnClose, setReturnFocusOnClose] = useState(true)
    const openCreate = () => {
        setReturnFocusOnClose(true)
        setCreateOpen(true)
    }
    const [newName, setNewName] = useState('')
    const [creating, setCreating] = useState(false)
    const completedJobs = useRef(new Set<string>())
    // Limpa o input do arquivo depois de cada escolha (RCHFLW-239): sem isso, escolher o MESMO arquivo de novo (o
    // reenvio de um documento que falhou) não disparava change e nada acontecia, sem aviso.
    const resetUploadRef = useRef<() => void>(null)

    const selected = bases.find(base => base.id === selectedId)

    const loadBases = useCallback(async () => {
        setLoading(true)
        setError(null)
        try {
            const result = await knowledgeApi.listBases()
            setBases(result)
            setSelectedId(current =>
                current && result.some(base => base.id === current)
                    ? current : result[0]?.id ?? null)
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : String(failure))
        } finally {
            setLoading(false)
        }
    }, [])

    // A base aberta agora. Uma resposta que chega depois de trocar de base é de outra base e não entra na tela
    // (QA8 RCHFLW-254): com a rede lenta, alternar entre A e B podia deixar os documentos da A dentro da B, e o
    // recarregar do fim de um envio feito na A também.
    const baseAberta = useRef(selectedId)
    baseAberta.current = selectedId
    const loadDetail = useCallback(async (baseId: string, quiet = false) => {
        if (!quiet) setDetailLoading(true)
        try {
            const [docs, indexVersions] = await Promise.all([
                knowledgeApi.listDocuments(baseId),
                knowledgeApi.versions(baseId),
            ])
            if (baseAberta.current !== baseId) return
            setDocuments(docs)
            setVersions(indexVersions)
            const metadata = await Promise.all(docs.map(document =>
                knowledgeApi.getFile(document.fileId).catch(() => null)))
            if (baseAberta.current !== baseId) return
            setFiles(Object.fromEntries(metadata.filter(Boolean)
                .map(file => [(file as StoredFile).id, file as StoredFile])))
        } catch (failure) {
            if (baseAberta.current !== baseId) return
            notifications.show({
                color: 'red',
                title: t('knowledge.loadFailed'),
                message: failure instanceof Error ? failure.message : String(failure),
            })
        } finally {
            if (!quiet && baseAberta.current === baseId) setDetailLoading(false)
        }
    }, [t])

    useEffect(() => { void loadBases() }, [loadBases])
    useEffect(() => {
        // Trocar de base zera o que era da anterior (RCHFLW-239): a aba Buscar mostrava os trechos, o texto e a versão
        // do índice da base A dentro da B, e a busca seguinte mandava a versão da A — que a B não tem, lista vazia.
        setHits([])
        setQuery('')
        setSearchVersion(undefined)
        setDocuments([])
        setVersions([])
        if (selectedId) void loadDetail(selectedId)
    }, [selectedId, loadDetail])

    // Documento ainda na fila ou processando sem um job conhecido nesta sessão (depois de um F5, ou enviado em outra
    // aba): o polling dos jobs não o alcança, e a linha ficava parada em "Na fila" para sempre (RCHFLW-239). Recarrega
    // a lista quieta até ele sair desses status.
    const pendingWithoutJob = documents.some(document =>
        (document.status === 'QUEUED' || document.status === 'PROCESSING') && !documentJobs[document.id])
    useEffect(() => {
        if (!selectedId || !pendingWithoutJob) return
        const timer = window.setInterval(() => { void loadDetail(selectedId, true) }, 3000)
        return () => window.clearInterval(timer)
    }, [selectedId, pendingWithoutJob, loadDetail])

    useEffect(() => {
        const active = Object.values(jobs).filter(job =>
            job.status === 'QUEUED' || job.status === 'RUNNING')
        if (active.length === 0) return
        const timer = window.setInterval(async () => {
            const updates = await Promise.all(active.map(job =>
                knowledgeApi.getJob(job.id).catch(() => job)))
            setJobs(current => ({
                ...current,
                ...Object.fromEntries(updates.map(job => [job.id, job])),
            }))
            const completed = updates.filter(job =>
                job.status !== 'QUEUED' && job.status !== 'RUNNING'
                && !completedJobs.current.has(job.id))
            if (completed.length && selectedId) {
                completed.forEach(job => completedJobs.current.add(job.id))
                void loadDetail(selectedId, true)
                completed.forEach(job => notifications.show({
                    color: job.status === 'SUCCEEDED' ? 'green' : 'red',
                    title: t(job.status === 'SUCCEEDED'
                        ? 'knowledge.ingestionComplete' : 'knowledge.ingestionFailed'),
                    // No sucesso o job.message é o status cru do servidor ("Completed"): o título já diz (QA8).
                    message: job.error ? erroDoDocumento(job.error, t)
                        : job.status === 'SUCCEEDED' ? undefined : job.message || undefined,
                }))
            }
        }, 1500)
        return () => window.clearInterval(timer)
    }, [jobs, selectedId, loadDetail, t])

    // Trava síncrona (RCHFLW-236): nome + Enter, Enter criava duas bases com o mesmo nome — o estado `creating`
    // só desabilita o botão no próximo render, e o Enter do campo não passa pelo botão.
    const creatingRef = useRef(false)
    const createBase = async () => {
        if (!newName.trim() || creatingRef.current) return
        creatingRef.current = true
        setCreating(true)
        try {
            const base = await knowledgeApi.createBase(newName.trim())
            setBases(current => [base, ...current])
            setSelectedId(base.id)
            setNewName('')
            setReturnFocusOnClose(false)
            setCreateOpen(false)
        } catch (failure) {
            // Nome repetido (409) ou longo demais (400) — QA8 KN-12: vinham como "Internal Server Error".
            const status = (failure as { status?: number })?.status
            notifications.show({ color: 'red', title: t('knowledge.createFailed'),
                message: status === 409 ? t('knowledge.nameExists')
                    : status === 400 && newName.trim().length > 255 ? t('knowledge.nameTooLong', { max: 255 })
                    : failure instanceof Error ? failure.message : String(failure) })
        } finally {
            creatingRef.current = false
            setCreating(false)
        }
    }

    const upload = async (file: File | null) => {
        resetUploadRef.current?.()
        if (!file || !selectedId) return
        // A mesma regra do servidor (FileStorageService): arquivo de 0 byte não é enviado. Antes o toast
        // mostrava o JSON cru da recusa, em inglês (RCHFLW-194).
        if (file.size === 0) {
            notifications.show({ color: 'red', title: t('knowledge.uploadFailed'),
                message: t('knowledge.emptyFile') })
            return
        }
        // Também a regra dos extratores do servidor: o seletor filtra, mas "Todos os arquivos" deixa escolher uma
        // imagem, que entrava e só falhava na indexação, em inglês (RCHFLW-212/213).
        if (!tipoSuportado(file)) {
            notifications.show({ color: 'red', title: t('knowledge.uploadFailed'),
                message: t('knowledge.unsupportedType', { name: file.name }) })
            return
        }
        // O limite do servidor (QA8 KN-14): acima dele o Tomcat recusava e a tela mostrava a exceção Java crua.
        if (file.size > MAX_UPLOAD_BYTES) {
            notifications.show({ color: 'red', title: t('knowledge.uploadFailed'),
                message: t('knowledge.fileTooLarge', { name: file.name, max: '25 MB' }) })
            return
        }
        // A base do envio, não a que estiver aberta quando ele terminar (QA8 KN-13): trocando de base com o botão
        // ainda girando, o documento aparecia na lista da outra base.
        const baseDoEnvio = selectedId
        setUploading(true)
        try {
            const stored = await knowledgeApi.upload(file)
            const submission = await knowledgeApi.ingest(baseDoEnvio, stored.id)
            setFiles(current => ({ ...current, [stored.id]: stored }))
            if (selectedRef.current === baseDoEnvio) setDocuments(current => [submission.document,
                ...current.filter(document => document.id !== submission.document.id)])
            setJobs(current => ({ ...current, [submission.job.id]: submission.job }))
            setDocumentJobs(current => ({
                ...current,
                [submission.document.id]: submission.job.id,
            }))
            // Um job reaberto mantém o id: sem isto o fim do reprocessamento não recarregaria a
            // lista nem avisaria, porque o id já constava como concluído.
            completedJobs.current.delete(submission.job.id)
            // Fora do QUEUED o servidor devolveu um documento que já existia e pode ter apagado
            // duplicados antigos que nunca foram processados; a lista é recarregada para refletir.
            if (submission.outcome !== 'QUEUED') void loadDetail(selectedId, true)
            notifications.show({
                color: submission.outcome === 'ALREADY_PRESENT' ? 'yellow' : 'blue',
                title: t(submission.outcome === 'ALREADY_PRESENT' ? 'knowledge.ingestionAlreadyPresent'
                    : submission.outcome === 'REPROCESSING' ? 'knowledge.ingestionReprocessing'
                        : 'knowledge.ingestionQueued'),
                message: file.name,
            })
        } catch (failure) {
            const code = (failure as { details?: Record<string, unknown> | null })?.details?.code
            notifications.show({ color: 'red', title: t('knowledge.uploadFailed'),
                message: code === 'UNSUPPORTED_DOCUMENT_TYPE' ? t('knowledge.unsupportedType', { name: file.name })
                    : failure instanceof Error ? failure.message : String(failure) })
        } finally {
            setUploading(false)
        }
    }

    // O que foi buscado por último (base + pergunta): "Nenhum trecho encontrado" é a resposta a uma busca, não ao que
    // ainda está sendo digitado — aparecia na primeira letra, antes de clicar em Buscar (QA8 RCHFLW-254).
    const [buscaFeita, setBuscaFeita] = useState<string | null>(null)
    const search = async () => {
        if (!selectedId || !query.trim()) return
        setSearching(true)
        try {
            setHits(await knowledgeApi.search(selectedId, query.trim(), searchVersion))
            setBuscaFeita(chaveDaBusca(selectedId, query))
        } catch (failure) {
            notifications.show({ color: 'red', title: t('knowledge.searchFailed'),
                message: failure instanceof Error ? failure.message : String(failure) })
        } finally {
            setSearching(false)
        }
    }

    const rollback = (version: IndexVersion) => confirmAction({
        title: t('knowledge.rollbackTitle'),
        message: t('knowledge.rollbackMessage', { id: version.id }),
        confirmLabel: t('knowledge.rollback'),
        danger: false,
        onConfirm: async () => {
            if (!selectedId) return
            try {
                await knowledgeApi.rollback(selectedId, version.id)
                await loadDetail(selectedId, true)
                setSearchVersion(undefined)
                notifications.show({ color: 'green', title: t('knowledge.rollbackComplete'),
                    message: version.id })
            } catch (failure) {
                notifications.show({ color: 'red', title: t('knowledge.rollbackFailed'),
                    message: failure instanceof Error ? failure.message : String(failure) })
            }
        },
    })

    const jobForDocument = (document: KnowledgeDocument) =>
        jobs[documentJobs[document.id]]

    // "Ver conteúdo" de um documento: os trechos indexados, na ordem do original (RCHFLW-220).
    const [content, setContent] = useState<{ name: string; chunks: DocumentChunk[] | null; error: string | null } | null>(null)
    const openContent = async (documentId: string, name: string) => {
        setContent({ name, chunks: null, error: null })
        try {
            const chunks = await knowledgeApi.chunks(documentId)
            setContent(atual => atual && atual.name === name
                ? { name, chunks: [...chunks].sort((a, b) => a.position - b.position), error: null } : atual)
        } catch (failure) {
            setContent(atual => atual && atual.name === name
                ? { name, chunks: null, error: failure instanceof Error ? failure.message : String(failure) } : atual)
        }
    }

    const documentRows = documents.map(document => {
        const file = files[document.fileId]
        const job = jobForDocument(document)
        const jobActive = !!job && (job.status === 'QUEUED' || job.status === 'RUNNING')
        const effectiveStatus = job?.status === 'RUNNING' ? 'PROCESSING' : document.status
        return {
            id: document.id,
            name: file?.originalName ?? document.fileId,
            detail: document.error ? erroDoDocumento(document.error, t) : formatBytes(file?.size),
            hasError: !!document.error,
            status: effectiveStatus,
            progress: jobActive ? job.progress : null,
            chunks: document.chunkCount,
            updatedAt: document.updatedAt,
        }
    })
    // Só o que a busca alcança, como o cartão de documentos prontos: um documento fora da versão ativa do índice
    // (NOT_IN_ACTIVE_INDEX, depois de restaurar uma anterior) mantém o chunkCount, mas a busca não o vê (QA8 RCHFLW-254).
    const totalChunks = documents.reduce((n, document) =>
        n + (document.status === 'READY' ? document.chunkCount ?? 0 : 0), 0)
    const readyDocuments = documents.filter(document => document.status === 'READY').length
    const activeVersion = versions.find(version => version.status === 'ACTIVE')

    const documentColumns: VxColumn[] = [
        // A mensagem de erro do documento (2ª linha) sai cortada na linha e o aviso que a mostra inteira some: ela
        // inteira fica no tooltip da célula (RCHFLW-273).
        colunaDupla({ field: 'name', title: t('knowledge.file'), width: 'auto', minWidth: 260,
            dica: (r: Registro) => (r.hasError ? String(r.detail ?? '') : undefined) },
            r => String(r.name), r => String(r.detail ?? '')),
        colunaStatus({ field: 'status', title: t('knowledge.status'), width: 190,
            fieldFormat: (r: Registro) => {
                const label = t(`knowledge.statuses.${r.status}`, { defaultValue: String(r.status) })
                return r.progress == null ? label : `${label} · ${Math.round(Number(r.progress))}%`
            } },
            r => statusColor(String(r.status))),
        { field: 'chunks', title: t('knowledge.chunks'), width: 110,
            fieldFormat: (r: Registro) => String(r.chunks ?? 0) } as VxColumn,
        colunaApagada({ field: 'updatedAt', title: t('knowledge.updated'), width: 210,
            fieldFormat: (r: Registro) => formatDate(r.updatedAt as string | null) }),
        // Ver o que foi indexado: é o que a IA usa para responder (RCHFLW-220).
        colunaAcoes([{ nome: 'view', icone: 'eye', rotulo: t('knowledge.viewContent'),
            mostrar: r => Number(r.chunks ?? 0) > 0 }]),
    ]

    // Em 1600 px os dois ids por inteiro (largura do conteúdo) empurravam a tabela: "Criada" cortava a hora e o
    // Restaurar só aparecia rolando na horizontal (RCHFLW-286). Os ids têm teto (cortados, a VTable mostra o inteiro
    // no tooltip), a data cabe inteira e as ações ficam presas à direita (rightFrozenColCount na tabela).
    const versionColumns: VxColumn[] = [
        colunaApagada({ field: 'id', title: t('knowledge.versionId'), width: 'auto', minWidth: 140, maxWidth: 200 }),
        colunaStatus({ field: 'status', title: t('knowledge.status'), width: 150,
            fieldFormat: (r: Registro) => t(`knowledge.statuses.${r.status}`, { defaultValue: String(r.status) }) },
            r => statusColor(String(r.status))),
        colunaApagada({ field: 'createdAt', title: t('knowledge.created'), width: 'auto', minWidth: 200,
            fieldFormat: (r: Registro) => formatDate(r.createdAt as string | null) }),
        colunaApagada({ field: 'basedOnVersionId', title: t('knowledge.basedOnCol'), width: 'auto', minWidth: 120,
            maxWidth: 200,
            fieldFormat: (r: Registro) => (r.basedOnVersionId ? String(r.basedOnVersionId) : '—') }),
        colunaAcoes([{ nome: 'rollback', icone: 'refresh', rotulo: t('knowledge.rollback'), cor: 'blue',
            mostrar: r => canUpdate && r.status === 'INACTIVE' }]),
    ]

    return (
        <Stack gap="lg" p="md" data-testid="knowledge-bases-page">
            <PageHeader
                icon={IconBook2}
                accent="teal"
                title={t('knowledge.title')}
                subtitle={t('knowledge.subtitle')}
                actions={<PermissionTooltip missing={missing}>
                    <Button leftSection={<IconPlus size={16} />} disabled={!canUpdate}
                        data-testid="knowledge-new-base"
                        onClick={openCreate}>{t('knowledge.newBase')}</Button>
                </PermissionTooltip>}
            />

            {error && <Alert color="red" variant="light" icon={<IconAlertCircle size={16} />}>{error}</Alert>}

            <SimpleGrid cols={{ base: 1, xs: 2, md: 4 }} spacing="md">
                <StatCard label={t('knowledge.stats.bases')} value={loading ? '—' : bases.length}
                          icon={IconBooks} accent="teal" hint={t('knowledge.hints.bases')} />
                <StatCard label={t('knowledge.documents')} value={selected ? documents.length : '—'}
                          icon={IconFileText} accent="blue"
                          hint={selected ? t('knowledge.hints.documents', { count: readyDocuments }) : t('knowledge.hints.noBase')} />
                <StatCard label={t('knowledge.chunks')} value={selected ? totalChunks : '—'}
                          icon={IconPuzzle} accent="violet" hint={t('knowledge.hints.chunks')} />
                <StatCard label={t('knowledge.stats.activeVersion')}
                          value={<Text component="span" inherit fz={20}>{activeVersion ? activeVersion.id.slice(-8) : '—'}</Text>}
                          icon={IconHistory} accent="amber"
                          hint={t('knowledge.hints.versions', { count: versions.length })} />
            </SimpleGrid>

            <Grid gap="md" align="flex-start">
                <Grid.Col span={{ base: 12, md: 4, lg: 3 }}>
                    <SectionCard
                        flush
                        icon={IconBooks}
                        accent="teal"
                        title={t('knowledge.bases')}
                        description={t('knowledge.basesHint')}
                        actions={
                            <Tooltip label={t('common.refresh')}>
                                <ActionIcon variant="subtle" color="gray" onClick={() => { void loadBases(); if (selectedId) void loadDetail(selectedId) }}
                                            aria-label={t('common.refresh')}>
                                    <IconRefresh size={15} />
                                </ActionIcon>
                            </Tooltip>
                        }
                    >
                        {loading ? (
                            <Stack gap="xs" p="md">
                                {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} height={44} radius="md" />)}
                            </Stack>
                        ) : bases.length === 0 ? (
                            <EmptyState compact icon={<IconBook2 />} accent="teal"
                                        title={t('knowledge.emptyTitle')} description={t('knowledge.empty')}
                                        // Sem workflow:update, o atalho não aparece (QA8 KN-10: abria o modal e o
                                        // servidor recusava com a frase em inglês).
                                        actionLabel={canUpdate ? t('knowledge.newBase') : undefined}
                                        onAction={canUpdate ? openCreate : undefined} />
                        ) : (
                            <Stack gap={4} p="xs">
                                {bases.map(base => {
                                    const active = selectedId === base.id
                                    return (
                                        <UnstyledButton key={base.id} onClick={() => setSelectedId(base.id)}
                                            aria-current={active || undefined}
                                            px="sm" py={8}
                                            style={{
                                                borderRadius: 10,
                                                background: active ? 'var(--mantine-color-teal-light)' : undefined,
                                                border: `1px solid ${active ? 'var(--mantine-color-teal-light-hover)' : 'transparent'}`,
                                            }}>
                                            <Group gap="sm" wrap="nowrap">
                                                <span className="af-stat-icon" data-accent={active ? 'teal' : 'slate'} aria-hidden
                                                      style={{ width: 30, height: 30, borderRadius: 8 }}>
                                                    <IconBook2 size={15} stroke={1.8} />
                                                </span>
                                                <Stack gap={0} style={{ minWidth: 0 }}>
                                                    <Text fw={600} size="sm" truncate>{base.name}</Text>
                                                    <Text size="xs" c="dimmed">{formatDate(base.createdAt)}</Text>
                                                </Stack>
                                            </Group>
                                        </UnstyledButton>
                                    )
                                })}
                            </Stack>
                        )}
                    </SectionCard>
                </Grid.Col>

                <Grid.Col span={{ base: 12, md: 8, lg: 9 }}>
                    {!selected ? (
                        <Paper withBorder>
                            <EmptyState icon={<IconDatabaseSearch />} accent="teal"
                                        title={t('knowledge.selectBaseTitle')}
                                        description={t('knowledge.selectBase')} />
                        </Paper>
                    ) : (
                        <SectionCard
                            flush
                            icon={IconDatabase}
                            accent="teal"
                            title={selected.name}
                            description={selected.id}
                            actions={
                                <PermissionTooltip missing={missing}>
                                    <FileButton onChange={upload} disabled={!canUpdate} resetRef={resetUploadRef}
                                        accept=".txt,.md,.markdown,.pdf,.docx,text/plain,text/markdown,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document">
                                        {props => <Button {...props} size="sm" loading={uploading}
                                            disabled={!canUpdate} data-testid="knowledge-upload"
                                            leftSection={<IconCloudUpload size={16} />}>
                                            {t('knowledge.upload')}
                                        </Button>}
                                    </FileButton>
                                </PermissionTooltip>
                            }
                        >
                            {detailLoading ? (
                                <Stack gap="xs" p="lg">
                                    {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} height={36} radius="sm" />)}
                                </Stack>
                            ) : (
                                <Tabs defaultValue="documents" keepMounted={false}>
                                    <Tabs.List px="md">
                                        <Tabs.Tab value="documents" leftSection={<IconBook2 size={15} />}>
                                            {t('knowledge.documents')} ({documents.length})
                                        </Tabs.Tab>
                                        <Tabs.Tab value="search" leftSection={<IconDatabaseSearch size={15} />}>
                                            {t('knowledge.search')}
                                        </Tabs.Tab>
                                        <Tabs.Tab value="versions" leftSection={<IconHistory size={15} />}>
                                            {t('knowledge.versions')} ({versions.length})
                                        </Tabs.Tab>
                                    </Tabs.List>

                                    <Tabs.Panel value="documents">
                                        <VxTable
                                            legenda={t('knowledge.documents')}
                                            records={documentRows}
                                            columns={documentColumns}
                                            rowHeight={58}
                                            emptyMessage={t('knowledge.noDocumentsTitle')}
                                            emptyDescription={t('knowledge.noDocuments')}
                                            emptyIcon={<IconCloudUpload />}
                                            emptyAccent="teal"
                                            testid="knowledge-documents"
                                            rowTestId={r => `knowledge-doc-${r.id}`}
                                            onIconClick={(nome, r) => {
                                                if (nome === 'view') void openContent(String(r.id), String(r.name))
                                            }}
                                        />
                                    </Tabs.Panel>

                                    <Tabs.Panel value="search" p="lg">
                                        <Stack>
                                            <Group align="flex-end">
                                                <TextInput style={{ flex: 1 }}
                                                    size="sm"
                                                    label={t('knowledge.query')}
                                                    placeholder={t('knowledge.queryPlaceholder')}
                                                    leftSection={<IconSearch size={14} />}
                                                    value={query}
                                                    onChange={event => setQuery(event.currentTarget.value)}
                                                    onKeyDown={event => {
                                                        if (event.key === 'Enter') void search()
                                                    }} />
                                                <Button onClick={() => void search()} loading={searching}
                                                    disabled={!query.trim()}
                                                    leftSection={<IconSearch size={16} />}>
                                                    {t('knowledge.search')}
                                                </Button>
                                            </Group>
                                            <Group gap="xs">
                                                <Text size="xs" c="dimmed">{t('knowledge.searchIn')}</Text>
                                                <Button size="compact-xs"
                                                    variant={!searchVersion ? 'light' : 'subtle'}
                                                    onClick={() => setSearchVersion(undefined)}>
                                                    {t('knowledge.activeVersion')}
                                                </Button>
                                                {versions.filter(version => version.status !== 'ACTIVE')
                                                    .slice(0, 4).map(version => (
                                                        <Button key={version.id} size="compact-xs"
                                                            variant={searchVersion === version.id ? 'light' : 'subtle'}
                                                            onClick={() => setSearchVersion(version.id)}>
                                                            {version.id.slice(-8)}
                                                        </Button>
                                                    ))}
                                            </Group>
                                            {hits.map(hit => (
                                                <Paper key={hit.chunkId} withBorder p="md">
                                                    <Group justify="space-between" mb="xs" wrap="nowrap">
                                                        <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
                                                            <IconFileText size={14} style={{ flexShrink: 0, color: 'var(--mantine-color-dimmed)' }} />
                                                            <Text size="xs" c="dimmed" truncate>
                                                                {files[documents.find(d => d.id === hit.documentId)?.fileId ?? '']
                                                                    ?.originalName ?? hit.documentId}
                                                            </Text>
                                                        </Group>
                                                        <Badge variant="light" color="teal">
                                                            {(hit.score * 100).toFixed(1)}%
                                                        </Badge>
                                                    </Group>
                                                    <Text size="sm" style={{ whiteSpace: 'pre-wrap' }} lh={1.55}>
                                                        {hit.content}
                                                    </Text>
                                                </Paper>
                                            ))}
                                            {!searching && hits.length === 0
                                                && buscaFeita === chaveDaBusca(selectedId, query) &&
                                                <EmptyState compact icon={<IconDatabaseSearch />} accent="teal"
                                                            title={t('knowledge.noResults')}
                                                            description={t('knowledge.noResultsHint')} />}
                                        </Stack>
                                    </Tabs.Panel>

                                    <Tabs.Panel value="versions">
                                        <VxTable
                                            legenda={t('knowledge.versions')}
                                            records={versions as unknown as Registro[]}
                                            columns={versionColumns}
                                            rightFrozenColCount={1}
                                            onIconClick={(nome, r) => {
                                                if (nome === 'rollback') void rollback(r as unknown as IndexVersion)
                                            }}
                                            emptyMessage={t('knowledge.noVersionsTitle')}
                                            emptyDescription={t('knowledge.noVersions')}
                                            emptyIcon={<IconHistory />}
                                            emptyAccent="amber"
                                            testid="knowledge-versions"
                                            rowTestId={r => `knowledge-version-${r.id}`}
                                        />
                                    </Tabs.Panel>
                                </Tabs>
                            )}
                        </SectionCard>
                    )}
                </Grid.Col>
            </Grid>

            <Modal opened={createOpen} onClose={() => { setCreateOpen(false); setNewName('') }}
                returnFocus={returnFocusOnClose}
                title={t('knowledge.createBase')}>
                <Stack>
                    <TextInput label={t('knowledge.name')} value={newName}
                        onChange={event => setNewName(event.currentTarget.value)}
                        onKeyDown={event => {
                            if (event.key === 'Enter') void createBase()
                        }} data-autofocus data-testid="knowledge-new-base-name" />
                    <Divider />
                    <Group justify="flex-end">
                        <Button variant="default" onClick={() => { setCreateOpen(false); setNewName('') }}>
                            {t('common.cancel')}
                        </Button>
                        <Button loading={creating} disabled={!newName.trim()}
                            onClick={() => void createBase()}>{t('common.create')}</Button>
                    </Group>
                </Stack>
            </Modal>

            <Modal opened={content !== null} onClose={() => setContent(null)} size="lg"
                title={content ? t('knowledge.contentTitle', { name: content.name }) : ''}
                data-testid="knowledge-content">
                {content?.error ? (
                    <Alert color="red" icon={<IconAlertCircle size={16} />}>{content.error}</Alert>
                ) : content?.chunks == null ? (
                    <Stack gap="xs">
                        <Skeleton height={60} /><Skeleton height={60} />
                    </Stack>
                ) : (
                    <Stack gap="sm">
                        <Text size="xs" c="dimmed">
                            {t('knowledge.contentHint', { count: content.chunks.length })}
                        </Text>
                        {content.chunks.map(chunk => (
                            <Paper key={chunk.id} withBorder p="sm" radius="md" data-testid="knowledge-chunk">
                                <Text size="xs" c="dimmed" mb={4}>
                                    {t('knowledge.contentChunk', { n: chunk.position + 1 })}
                                </Text>
                                <Text size="sm" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                                    {chunk.content}
                                </Text>
                            </Paper>
                        ))}
                    </Stack>
                )}
            </Modal>
        </Stack>
    )
}

/** Os tipos que os extratores do servidor leem (PlainText/Pdf/Docx DocumentExtractor), pela mesma regra. */
/** A busca feita: a base e a pergunta como foi enviada. */
const chaveDaBusca = (baseId: string | null, pergunta: string) => `${baseId ?? ''}\u0000${pergunta.trim()}`

const EXTENSOES_SUPORTADAS = ['.txt', '.md', '.markdown', '.pdf', '.docx']
const TIPOS_SUPORTADOS = ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']

/** O limite de upload do servidor (archflow.storage.max-file-size, 25 MB). */
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024

export function tipoSuportado(file: { name: string; type: string }): boolean {
    const nome = file.name.trim().toLowerCase()
    const tipo = (file.type ?? '').trim().toLowerCase()
    return tipo.startsWith('text/') || TIPOS_SUPORTADOS.includes(tipo)
        || EXTENSOES_SUPORTADAS.some(ext => nome.endsWith(ext))
}

/**
 * O erro gravado no documento vem do servidor, em inglês. Os que os extratores produzem (tipo não suportado, texto
 * fora de UTF-8, PDF protegido ou ilegível, DOCX ilegível, sem texto, grande demais) ganham a frase traduzida
 * (RCHFLW-239); qualquer outro aparece como veio.
 */
export function erroDoDocumento(erro: string, t: (k: string, o?: Record<string, unknown>) => string): string {
    const texto = erro.trim()
    const tipo = /^Unsupported document type: (.*)$/.exec(texto)
    if (tipo) return t('knowledge.unsupportedTypeOf', { type: tipo[1] })
    const caracteres = /^Extracted document exceeds (\d+) characters$/.exec(texto)
    if (caracteres) return t('knowledge.docErrors.tooManyCharacters', { max: Number(caracteres[1]).toLocaleString() })
    const paginas = /^PDF exceeds the limit of (\d+) pages$/.exec(texto)
    if (paginas) return t('knowledge.docErrors.tooManyPages', { max: paginas[1] })
    const fixo = ERROS_FIXOS[texto]
    return fixo ? t(`knowledge.docErrors.${fixo}`) : erro
}

const ERROS_FIXOS: Record<string, string> = {
    'Text document is not valid UTF-8': 'notUtf8',
    'Encrypted PDF documents are not supported': 'encryptedPdf',
    'Could not extract text from PDF': 'pdfUnreadable',
    'Could not extract text from DOCX': 'docxUnreadable',
    'Document contains no text': 'noText',
    // O provedor de embeddings recusou ou não respondeu (chave, cota, rede) — QA8 KN.
    'Embedding provider request failed': 'embeddingFailed',
}
