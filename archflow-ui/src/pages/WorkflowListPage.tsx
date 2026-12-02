import {
    Button, Group, Text, TextInput, Stack, LoadingOverlay, Modal,
    Alert, SimpleGrid, Card, Badge, ActionIcon, Tooltip, Paper, Anchor,
} from '@mantine/core';
import {
    IconPlus, IconSearch, IconPlayerPlay, IconPencil, IconTrash,
    IconAlertCircle, IconRobot, IconFileText, IconPlayerPause,
    IconAlertTriangle, IconTopologyRing, IconTemplate, IconSparkles, IconBolt,
} from '@tabler/icons-react';
import { useEffect, useRef, useState, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LONG_NOTIFICATION_STYLES } from '../lib/longNotification';
import { useWorkflowStore } from '../stores/workflow-store';
import { ApiError, executionApi, workflowApi } from '../services/api';
import { OptionCard } from '../components/OptionCard';
import { PageHeader, type Accent } from '../components/PageHeader';
import { StatCard } from '../components/admin/StatCard';
import EmptyState from '../components/EmptyState';
import { RunInputModal } from '../components/RunInputModal';
import { toExecuteBody } from '../lib/runInput';
import { productionRunDocument } from '../lib/runTarget';
import { usePermissions } from '../lib/permissions';
import { notifications } from '@mantine/notifications';
import { hasRunBlockers, runBlockers, runBlockersMessage, RUN_BLOCKED_NOTIFICATION_ID } from '../components/FlowCanvas/runReadiness';
import { workflowDataFromDocument } from '../components/FlowCanvas/workflowSerde';
import { matchesSearch } from '../lib/searchText';
import { workflowsNeedingAttention } from '../lib/workflowAttention';
import { mensagemDoErro } from '../lib/errorMessage';

/*
 * Dois conceitos que o card misturava (RCHFLW-132), lidos do código e não inventados aqui:
 *  - o que o Rodar executa: a versão implantada em PRODUCTION ("Publicar" no editor) ou, sem ela, o rascunho
 *    salvo — a regra do SpringWorkflowCrudController.execute, que a lista devolve em `publishedVersion`;
 *  - o rótulo do ciclo de vida (`status`: draft/active/archived) que o "Ativar" troca. Nada na execução o lê.
 * O selo principal é o primeiro, porque é o que muda o resultado do Rodar; o rótulo aparece à parte, e só
 * quando não é o padrão.
 */
const STATUS_COLOR: Record<string, string> = {
    active: 'teal',
    paused: 'yellow',
    failed: 'red',
};

export default function WorkflowListPage() {
    const navigate = useNavigate();
    const { t, i18n } = useTranslation();
    const { workflows, loading, error, workflowsStatus, fetchWorkflows, deleteWorkflow, executeWorkflow } = useWorkflowStore();
    // A lista não carregou (QA8 ED-21): os contadores iam a 0 e aparecia "Nenhum fluxo ainda — crie o primeiro", como
    // se o workspace estivesse vazio.
    const indisponivel = workflowsStatus === 'failed';
    const [search, setSearch] = useState('');
    const [deleteId, setDeleteId] = useState<string | null>(null);
    // RCHFLW-74: só oferece o que o papel permite — o backend responde 403 ao resto.
    const can = usePermissions();
    const canCreate = can('workflow:create');
    const canUpdate = can('workflow:update');
    const canDelete = can('workflow:delete');
    const canExecute = can('workflow:execute');

    useEffect(() => { fetchWorkflows() }, [fetchWorkflows]);

    const filtered = useMemo(() => {
        // Sem acento e sem caixa (QA8): "devolucao" acha "Devolução".
        if (!search.trim()) return workflows;
        return workflows.filter(w => matchesSearch(search, w.name, w.description));
    }, [search, workflows]);

    // "Pedem atenção" vem das execuções (QA8): falha e pausa são estados da execução, não do fluxo. Lido à parte do
    // store, para não mexer no `loading` que a lista e o editor usam.
    const [attentionIds, setAttentionIds] = useState<Set<string>>(new Set());
    useEffect(() => {
        let vivo = true;
        Promise.resolve()
            .then(() => executionApi.list({ limit: 200 }))
            .then(execs => { if (vivo && Array.isArray(execs)) setAttentionIds(workflowsNeedingAttention(execs)); })
            .catch(() => { /* sem as execuções o cartão fica em 0, como antes */ });
        return () => { vivo = false; };
    }, [workflows]);

    const counts = useMemo(() => ({
        published: workflows.filter(w => w.publishedVersion != null).length,
        unpublished: workflows.filter(w => w.publishedVersion == null).length,
        attention: workflows.filter(w => attentionIds.has(w.id)).length,
    }), [workflows, attentionIds]);
    const totalSteps = useMemo(() => workflows.reduce((n, w) => n + (w.stepCount ?? 0), 0), [workflows]);

    // O diálogo diz qual fluxo sai e que o histórico fica (RCHFLW-122); o servidor recusa (409) enquanto houver
    // execução em andamento ou pausada, e o motivo aparece no próprio diálogo, que continua aberto — com as
    // execuções que o servidor diz que impedem a exclusão, cada uma levando ao detalhe onde se cancela ou decide.
    const [deleteError, setDeleteError] = useState<{ message: string; executions: string[] } | null>(null);
    const deleting = workflows.find(w => w.id === deleteId);
    const closeDelete = () => { setDeleteId(null); setDeleteError(null); };
    const handleDelete = async () => {
        if (!deleteId) return;
        try {
            await deleteWorkflow(deleteId);
            closeDelete();
        } catch (e) {
            // Já excluído em outra aba (QA8 ED-14): o diálogo mostrava só "HTTP 404" e o card ficava na lista.
            // É o que o usuário queria — tira o card e avisa.
            if (e instanceof ApiError && e.status === 404) {
                useWorkflowStore.setState(st => ({ workflows: st.workflows.filter(w => w.id !== deleteId) }));
                closeDelete();
                notifications.show({ color: 'gray', message: t('workflows.deleteModal.alreadyDeleted') });
                return;
            }
            const details = e instanceof ApiError && e.status === 409 ? e.details : null;
            if (details?.code === 'WORKFLOW_HAS_ACTIVE_EXECUTIONS') {
                const executions = Array.isArray(details.executions)
                    ? details.executions.filter((id): id is string => typeof id === 'string') : [];
                setDeleteError({ message: t('workflows.deleteModal.blocked'), executions });
            } else {
                setDeleteError({ message: e instanceof Error ? e.message : String(e), executions: [] });
            }
        }
    };

    // Um clique por exclusão (QA8): o duplo clique em Excluir mandava dois DELETE, e o 404 do segundo virava o erro
    // que o diálogo do próximo fluxo abria mostrando.
    // A trava é um ref (síncrona): dois cliques no mesmo quadro veriam o estado ainda falso.
    const deleteLockRef = useRef(false);
    const [deleteBusy, setDeleteBusy] = useState(false);
    const confirmDelete = async () => {
        if (deleteLockRef.current) return;
        deleteLockRef.current = true;
        setDeleteBusy(true);
        try { await handleDelete(); } finally { deleteLockRef.current = false; setDeleteBusy(false); }
    };
    const openDelete = (id: string) => { setDeleteError(null); setDeleteId(id); };

    // Ativar/Desativar falhava em silêncio (QA8): 403, 404 ou rede não diziam nada e o card ficava como estava.
    const handleToggleStatus = async (id: string, currentStatus: string) => {
        try {
            await workflowApi.setStatus(id, currentStatus === 'active' ? 'draft' : 'active');
        } catch (e) {
            notifications.show({
                color: 'red',
                title: t('workflows.toggleError'),
                message: e instanceof ApiError && e.status === 404 ? t('workflows.toggleErrorNotFound')
                    : e instanceof ApiError && e.status === 403 ? t('workflows.toggleErrorForbidden')
                        : mensagemDoErro(e, t('workflows.toggleErrorMsg')),
            });
        }
        // Relê mesmo na falha: o fluxo pode ter sido excluído ou mudado em outra aba.
        await fetchWorkflows().catch(() => { /* o erro da lista aparece no alerta da página */ });
    };
    // Rodar pede a entrada antes (RunInputModal); sem ela o fluxo rodava sempre sem input.
    const [runId, setRunId] = useState<string | null>(null);
    /**
     * Antes do modal, a mesma checagem do Executar do editor (RCHFLW-133): nó sem execução, campo obrigatório
     * vazio, condição que o motor não avalia. Pelo editor o run era impedido com o aviso nomeando o nó; pela lista
     * a execução era criada e terminava FAILED. Confere o documento que o Rodar executa — a versão em produção,
     * ou o rascunho —, não o canvas. Sem conseguir ler esse documento, segue para o modal: o servidor recusa o
     * mesmo no início da execução, e a tela não afirma o que não sabe.
     */
    // O aviso "Execução impedida" é desta lista: some ao sair dela (RCHFLW-214).
    useEffect(() => () => { notifications.hide(RUN_BLOCKED_NOTIFICATION_ID) }, []);

    const handleRunClick = async (id: string) => {
        const run = await productionRunDocument(id);
        if (run) {
            const data = workflowDataFromDocument(run.document);
            const blockers = runBlockers(data.steps.map(s => ({
                id: s.id, label: s.label, componentId: s.componentId, type: s.type, config: s.config,
            })), data.connections);
            notifications.hide(RUN_BLOCKED_NOTIFICATION_ID);
            if (hasRunBlockers(blockers)) {
                notifications.show({
                    id: RUN_BLOCKED_NOTIFICATION_ID,
                    title: t('editor.notif.runBlocked'),
                    // O que roda pela lista é a versão publicada (QA8 ED-13): sem dizer isso, o aviso citava um nó
                    // que o editor (o rascunho) já não tinha, e nada indicava que era preciso publicar de novo.
                    message: run.target.kind === 'published'
                        ? `${t('workflows.runBlockedPublished', { number: run.target.number })} ${runBlockersMessage(t, blockers)}`
                        : runBlockersMessage(t, blockers),
                    styles: LONG_NOTIFICATION_STYLES,
                    color: 'red',
                    autoClose: false,
                });
                return;
            }
        }
        setRunId(id);
    };
    const handleExecute = async (id: string, inputText: string) => {
        setRunId(null);
        try { const eid = await executeWorkflow(id, toExecuteBody(inputText)); navigate(`/executions/${encodeURIComponent(eid)}`); } catch { /* surfaced via store error state */ }
    };

    // Creation offers three paths (modal): blank canvas, template gallery,
    // or AI generation (blank workflow + the editor's AI prompt pre-opened).
    // Começar do zero e Gerar com IA abrem um RASCUNHO no editor, sem gravar nada (RCHFLW-131): o fluxo nasce no
    // primeiro Salvar ou quando a IA monta o primeiro nó. Antes um fluxo vazio era gravado aqui, e quem fechava
    // sem fazer nada deixava um "Fluxo sem título" com 0 passos.
    const [createOpen, setCreateOpen] = useState(false);
    const createBlank = (withAi: boolean) => {
        setCreateOpen(false);
        navigate(withAi ? '/editor?new=1&ai=1' : '/editor?new=1');
    };
    const handleNew = () => setCreateOpen(true);

    // /workflows?new=1 opens the create modal; ?new=ai goes straight to the
    // AI path (both used by the dashboard's quick actions). Strip the param
    // so refresh/back don't re-trigger.
    const [searchParams, setSearchParams] = useSearchParams();
    useEffect(() => {
        const mode = searchParams.get('new');
        if (!mode) return;
        const next = new URLSearchParams(searchParams);
        next.delete('new');
        setSearchParams(next, { replace: true });
        if (!canCreate) return;
        if (mode === 'ai') createBlank(true);
        else setCreateOpen(true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [searchParams]);

    return (
        <Stack gap="lg" p="md" pos="relative">
            <LoadingOverlay visible={loading && workflows.length === 0} zIndex={5} />

            <PageHeader
                icon={IconTopologyRing}
                accent="blue"
                title={t('workflows.title')}
                subtitle={t('workflows.subtitle')}
                actions={
                    <>
                        <Button variant="default" leftSection={<IconTemplate size={16} />}
                                onClick={() => navigate('/templates')}>
                            {t('workflows.browseTemplates')}
                        </Button>
                        {canCreate && (
                            <Button leftSection={<IconPlus size={16} />} onClick={handleNew} data-testid="workflow-new">
                                {t('workflows.newWorkflow')}
                            </Button>
                        )}
                    </>
                }
            />

            {error && <Alert color="red" variant="light" icon={<IconAlertCircle size={16} />}>{error}</Alert>}

            <SimpleGrid cols={{ base: 1, xs: 2, md: 4 }} spacing="md">
                <StatCard label={t('workflows.stats.total')} value={indisponivel ? '—' : workflows.length} icon={IconTopologyRing}
                          accent="blue" hint={t('workflows.hints.total', { count: totalSteps })} />
                <StatCard label={t('workflows.stats.published')} value={indisponivel ? '—' : counts.published} icon={IconBolt}
                          accent="teal" hint={t('workflows.hints.published')} />
                <StatCard label={t('workflows.stats.unpublished')} value={indisponivel ? '—' : counts.unpublished} icon={IconFileText}
                          accent="slate" hint={t('workflows.hints.unpublished')} />
                <StatCard label={t('workflows.stats.attention')} value={indisponivel ? '—' : counts.attention} icon={IconAlertTriangle}
                          accent="rose" color={counts.attention > 0 ? 'red' : undefined}
                          hint={t('workflows.hints.attention')} />
            </SimpleGrid>

            <Group justify="space-between" wrap="wrap" gap="sm">
                <TextInput
                    aria-label={t('workflows.search')}
                    placeholder={t('workflows.search')}
                    leftSection={<IconSearch size={14} />}
                    value={search}
                    onChange={e => setSearch(e.currentTarget.value)}
                    w={420}
                    maw="100%"
                />
                {workflows.length > 0 && (
                    <Text size="xs" c="dimmed">
                        {t('workflows.showing', { shown: filtered.length, total: workflows.length })}
                    </Text>
                )}
            </Group>
            {workflows.length > 0 && (
                <Text size="xs" c="dimmed" mt={-8} data-testid="workflows-publish-vs-activate">
                    {t('workflows.publishVsActivate')}
                </Text>
            )}

            {indisponivel && workflows.length === 0 ? (
                <Paper withBorder>
                    <EmptyState icon={<IconAlertCircle />} accent="rose" title={t('workflows.unavailable')}
                                description={t('workflows.unavailableHint')}
                                actionLabel={t('common.refresh')} onAction={() => { void fetchWorkflows({ force: true }) }} />
                </Paper>
            ) : filtered.length === 0 && !loading ? (
                <Paper withBorder>
                    <EmptyState
                        icon={workflows.length === 0 ? <IconTopologyRing /> : <IconSearch />}
                        accent="blue"
                        title={workflows.length === 0 ? t('workflows.empty') : t('workflows.noMatches')}
                        description={workflows.length === 0 ? t('workflows.emptyHint') : t('workflows.noMatchesHint')}
                    >
                        {workflows.length === 0 ? (
                            <Group mt="xs" gap="sm" justify="center">
                                {canCreate && (
                                    <Button leftSection={<IconPlus size={16} />} onClick={handleNew}>
                                        {t('workflows.createWorkflow')}
                                    </Button>
                                )}
                                <Button
                                    variant="light"
                                    leftSection={<IconTemplate size={16} />}
                                    onClick={() => navigate('/templates')}
                                >
                                    {t('workflows.browseTemplates')}
                                </Button>
                            </Group>
                        ) : (
                            <Button variant="light" size="xs" mt="xs" onClick={() => setSearch('')}>
                                {t('workflows.clearSearch')}
                            </Button>
                        )}
                    </EmptyState>
                </Paper>
            ) : (
                <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
                    {filtered.map(w => {
                        const published = w.publishedVersion != null;
                        const accent: Accent = published ? 'teal' : 'slate';
                        const RunsIcon = published ? IconRobot : IconFileText;
                        const open = () => navigate(`/editor/${w.id}`);
                        const toggleLabel = w.status === 'active'
                            ? t('workflows.actions.deactivate')
                            : t('workflows.actions.activate');
                        return (
                            <Card
                                key={w.id}
                                withBorder
                                padding="lg"
                                data-testid={`workflow-card-${w.id}`}
                                aria-label={w.name}
                                role="button"
                                tabIndex={0}
                                onClick={open}
                                onKeyDown={(e) => {
                                    if (e.target !== e.currentTarget) return;
                                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
                                }}
                                style={{ cursor: 'pointer', display: 'flex', flexDirection: 'column' }}
                            >
                                <Group align="flex-start" gap="sm" wrap="nowrap" mb="md">
                                    <span className="af-stat-icon" data-accent={accent} aria-hidden
                                          style={{ width: 40, height: 40, borderRadius: 11 }}>
                                        <IconTopologyRing size={20} stroke={1.8} />
                                    </span>
                                    <Stack gap={2} style={{ minWidth: 0, flex: 1 }}>
                                        <Text fw={600} size="sm" lineClamp={1}>{w.name}</Text>
                                        <Text size="xs" c="dimmed" lineClamp={2} mih={34}>
                                            {w.description || t('workflows.noDescription')}
                                        </Text>
                                    </Stack>
                                    <Stack gap={4} align="flex-end" style={{ flexShrink: 0 }}>
                                        <Tooltip multiline w={260} label={published
                                            ? t('runInput.target.published', { number: w.publishedVersion })
                                            : t('runInput.target.unpublished')}>
                                            <Badge size="sm" variant="light" color={published ? 'teal' : 'gray'}
                                                   leftSection={<RunsIcon size={11} />}
                                                   data-testid={`workflow-runs-${w.id}`}>
                                                {published
                                                    ? t('workflows.runs.published', { number: w.publishedVersion })
                                                    : t('workflows.runs.draft')}
                                            </Badge>
                                        </Tooltip>
                                        {w.status !== 'draft' && (
                                            <Tooltip multiline w={260} label={t('workflows.lifecycleHint')}>
                                                <Badge size="xs" variant="outline"
                                                       color={STATUS_COLOR[w.status] ?? 'gray'}
                                                       data-testid={`workflow-lifecycle-${w.id}`}>
                                                    {t(`workflows.status.${w.status}`, { defaultValue: w.status.charAt(0).toUpperCase() + w.status.slice(1) })}
                                                </Badge>
                                            </Tooltip>
                                        )}
                                    </Stack>
                                </Group>

                                <Group gap="lg" wrap="wrap" mb="md" mt="auto">
                                    <Stack gap={0}>
                                        <Text size="10px" c="dimmed" tt="uppercase" fw={600} style={{ letterSpacing: '0.06em' }}>
                                            {t('workflows.card.version')}
                                        </Text>
                                        <Text size="xs" fw={500}>{w.version}</Text>
                                    </Stack>
                                    <Stack gap={0}>
                                        <Text size="10px" c="dimmed" tt="uppercase" fw={600} style={{ letterSpacing: '0.06em' }}>
                                            {t('workflows.card.steps')}
                                        </Text>
                                        <Text size="xs" fw={500}>{t('workflows.stepCount', { count: w.stepCount })}</Text>
                                    </Stack>
                                    <Stack gap={0}>
                                        <Text size="10px" c="dimmed" tt="uppercase" fw={600} style={{ letterSpacing: '0.06em' }}>
                                            {t('workflows.card.updated')}
                                        </Text>
                                        <Text size="xs" fw={500}>
                                            {new Date(w.updatedAt).toLocaleDateString(i18n.resolvedLanguage ?? i18n.language)}
                                        </Text>
                                    </Stack>
                                </Group>

                                <Group
                                    gap={4}
                                    pt="sm"
                                    justify="space-between"
                                    style={{ borderTop: '1px solid var(--surface-border)' }}
                                    onClick={e => e.stopPropagation()}
                                >
                                    <Group gap={4}>
                                        {/* Sem workflow:update o card ainda abre o editor, só para leitura. */}
                                        {canUpdate && (
                                            <Tooltip label={t('workflows.actions.edit')}>
                                                <ActionIcon variant="subtle" color="gray" aria-label={t('workflows.actions.edit')}
                                                            onClick={open}>
                                                    <IconPencil size={16} />
                                                </ActionIcon>
                                            </Tooltip>
                                        )}
                                        {canUpdate && (
                                            <Tooltip multiline w={260} label={`${toggleLabel} — ${t('workflows.lifecycleHint')}`}>
                                                <ActionIcon
                                                    variant="subtle"
                                                    color={w.status === 'active' ? 'yellow' : 'teal'}
                                                    aria-label={toggleLabel}
                                                    onClick={() => void handleToggleStatus(w.id, w.status)}
                                                >
                                                    {w.status === 'active' ? <IconPlayerPause size={16} /> : <IconRobot size={16} />}
                                                </ActionIcon>
                                            </Tooltip>
                                        )}
                                        {canDelete && (
                                            <Tooltip label={t('workflows.actions.delete')}>
                                                <ActionIcon variant="subtle" color="red" aria-label={t('workflows.actions.delete')}
                                                            onClick={() => openDelete(w.id)}>
                                                    <IconTrash size={16} />
                                                </ActionIcon>
                                            </Tooltip>
                                        )}
                                    </Group>
                                    {canExecute && <Button
                                        size="compact-sm"
                                        variant="light"
                                        color="violet"
                                        leftSection={<IconPlayerPlay size={14} />}
                                        aria-label={t('workflows.actions.execute')}
                                        onClick={() => void handleRunClick(w.id)}
                                    >
                                        {t('workflows.actions.run')}
                                    </Button>}
                                </Group>
                            </Card>
                        );
                    })}
                </SimpleGrid>
            )}

            {runId && (
                <RunInputModal
                    workflowId={runId}
                    opened
                    onClose={() => setRunId(null)}
                    onConfirm={(text) => { void handleExecute(runId, text); }}
                    runs="production"
                />
            )}

            <Modal opened={!!deleteId} onClose={closeDelete} title={t('workflows.deleteModal.title')} centered>
                <Text size="sm" data-testid="delete-workflow-message">
                    {t('workflows.deleteModal.message', { name: deleting?.name ?? deleteId ?? '' })}
                </Text>
                {deleteError && (
                    <Alert color="red" variant="light" mt="sm" icon={<IconAlertCircle size={16} />}
                           data-testid="delete-workflow-error">
                        <Text size="sm" data-testid="delete-workflow-error-message">{deleteError.message}</Text>
                        {deleteError.executions.length > 0 && (
                            <Text size="sm" mt={4} data-testid="delete-workflow-blocking">
                                {t('workflows.deleteModal.blockedBy')}{' '}
                                {deleteError.executions.map((id, i) => (
                                    <span key={id}>
                                        {i > 0 && ', '}
                                        <Anchor component="button" type="button" size="sm"
                                                onClick={() => navigate(`/executions/${id}`)}>{id}</Anchor>
                                    </span>
                                ))}
                            </Text>
                        )}
                    </Alert>
                )}
                <Group justify="flex-end" mt="md">
                    <Button variant="light" onClick={closeDelete}>{t('common.cancel')}</Button>
                    <Button color="red" onClick={() => void confirmDelete()} loading={deleteBusy}
                            data-testid="delete-workflow-confirm">{t('common.delete')}</Button>
                </Group>
            </Modal>

            <Modal
                opened={createOpen}
                onClose={() => setCreateOpen(false)}
                title={t('workflows.createModal.title')}
                centered
            >
                <Stack gap="sm">
                    <OptionCard
                        icon={<IconPlus size={20} />}
                        color="blue"
                        title={t('workflows.createModal.blank')}
                        description={t('workflows.createModal.blankHint')}
                        onClick={() => createBlank(false)}
                        testId="create-blank"
                    />
                    <OptionCard
                        icon={<IconSparkles size={20} />}
                        color="grape"
                        title={t('workflows.createModal.ai')}
                        description={t('workflows.createModal.aiHint')}
                        onClick={() => createBlank(true)}
                        testId="create-ai"
                    />
                    <OptionCard
                        icon={<IconTemplate size={20} />}
                        color="teal"
                        title={t('workflows.createModal.template')}
                        description={t('workflows.createModal.templateHint')}
                        onClick={() => { setCreateOpen(false); navigate('/templates'); }}
                        testId="create-template"
                    />
                </Stack>
            </Modal>
        </Stack>
    );
}
