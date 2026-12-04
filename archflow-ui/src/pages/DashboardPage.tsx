import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Button, SimpleGrid, Stack, Text } from '@mantine/core';
import {
    IconPlus, IconSparkles, IconTemplate, IconTopologyRing, IconShieldCheck, IconLayoutDashboard,
    IconBolt, IconAlertTriangle, IconPlayerPlay, IconArrowRight, IconAlertCircle,
} from '@tabler/icons-react';
import { useWorkflowStore } from '../stores/workflow-store';
import { useTenantStore } from '../stores/useTenantStore';
import { approvalTenantParam } from '../lib/approvalTenant';
import { approvalApi } from '../services/approval-api';
import { StatCard } from '../components/admin/StatCard';
import { OptionCard } from '../components/OptionCard';
import { PageHeader } from '../components/PageHeader';
import { SectionCard } from '../components/SectionCard';
import { VxTable, colunaStatus, colunaApagada, type VxColumn } from '../components/VTable';
import { EXECUTION_STATUS_COLOR } from '../lib/executionStatus';
import { formatDuration, formatInstant } from '../lib/format';
import { usePermissions } from '../lib/permissions';

/** Recent-activity window: enough for the table and a meaningful failure count. */
const RECENT_EXECUTIONS_LIMIT = 25;

/**
 * Post-login home: at-a-glance health (workflows, recent runs, pending
 * approvals) plus the three creation paths, so a returning user lands on
 * activity instead of a bare list. The workflow list itself lives at
 * /workflows.
 */
export default function DashboardPage() {
    const navigate = useNavigate();
    // RCHFLW-74: os atalhos de criação só para quem tem workflow:create.
    const canCreate = usePermissions()('workflow:create');
    const { t, i18n } = useTranslation();
    const locale = i18n.resolvedLanguage ?? i18n.language;
    const { workflows, executions, loading, workflowsStatus, executionsStatus, fetchWorkflows, fetchExecutions }
        = useWorkflowStore();
    // RCHFLW-199: com a API fora, a falha virava "vazio" — "Nenhuma falha — tudo certo" e "Nenhuma execução
    // ainda". Cada lista com o próprio estado (RCHFLW-266): só /executions falhando não apaga os números de fluxos.
    const workflowsUnavailable = workflowsStatus === 'failed';
    // Ainda carregando (QA8 CP-01): o cartão mostrava "0" e "0 workflows no seu workspace", como se fosse zero.
    const workflowsPending = workflowsStatus === 'idle' || workflowsStatus === 'loading';
    const unavailable = executionsStatus === 'failed';
    const { impersonating, currentRole } = useTenantStore();
    // undefined = carregando; null = a contagem falhou. O atalho dizia "0 solicitações" nos dois casos (QA8).
    const [pendingApprovals, setPendingApprovals] = useState<number | null | undefined>(undefined);

    useEffect(() => {
        fetchWorkflows();
        // Bounded fetch: the dashboard needs 5 rows and a recent-failure
        // count, not the tenant's entire execution history.
        fetchExecutions(undefined, RECENT_EXECUTIONS_LIMIT);
    }, [fetchWorkflows, fetchExecutions]);

    useEffect(() => {
        const tenantId = approvalTenantParam(impersonating, currentRole);
        approvalApi.pendingCount(tenantId)
            .then((res) => setPendingApprovals(res.count))
            .catch(() => setPendingApprovals(null));
    }, [impersonating, currentRole]);

    // Os que o Rodar executa pela versão publicada em produção (RCHFLW-132). Antes contava o rótulo do "Ativar",
    // que nada na execução lê, sob a dica "Rodando em produção": um fluxo com a v1 em produção contava 0.
    const publishedWorkflows = workflows.filter((w) => w.publishedVersion != null).length;
    const failedRuns = executions.filter((e) => e.status === 'FAILED').length;
    const recent = executions.slice(0, 5);

    const colunas = useMemo((): VxColumn[] => [
        { field: 'workflowName', title: t('executions.cols.workflow'), width: 'auto', minWidth: 220,
          style: { fontWeight: 600 } },
        colunaStatus(
            { field: 'status', title: t('executions.cols.status'), width: 160,
              fieldFormat: (r) => t(`executions.statuses.${r.status}`, { defaultValue: String(r.status) }) },
            (r) => EXECUTION_STATUS_COLOR[r.status as keyof typeof EXECUTION_STATUS_COLOR] ?? 'gray',
        ),
        colunaApagada({ field: 'startedAt', title: t('executions.cols.started'), width: 220,
          fieldFormat: (r) => formatInstant(r.startedAt as string, locale) }),
        colunaApagada({ field: 'duration', title: t('executions.cols.duration'), width: 120,
          fieldFormat: (r) => (r.status === 'RUNNING' ? '…' : formatDuration(r.duration as number)) }),
    ], [t, locale]);

    return (
        <Stack gap="lg" p="md" data-testid="dashboard">
            <PageHeader
                icon={IconLayoutDashboard}
                accent="blue"
                title={t('dashboard.title')}
                subtitle={t('dashboard.subtitle')}
                actions={
                    <>
                        {canCreate && (
                            <Button
                                variant="light"
                                color="grape"
                                leftSection={<IconSparkles size={16} />}
                                onClick={() => navigate('/workflows?new=ai')}
                            >
                                {t('workflows.createModal.ai')}
                            </Button>
                        )}
                        <Button
                            variant="default"
                            leftSection={<IconTemplate size={16} />}
                            onClick={() => navigate('/templates')}
                        >
                            {t('workflows.browseTemplates')}
                        </Button>
                        {canCreate && (
                            <Button
                                leftSection={<IconPlus size={16} />}
                                onClick={() => navigate('/workflows?new=1')}
                                data-testid="dashboard-new"
                            >
                                {t('workflows.newWorkflow')}
                            </Button>
                        )}
                    </>
                }
            />

            {(unavailable || workflowsUnavailable) && (
                <Alert color="red" variant="light" icon={<IconAlertCircle size={16} />}
                       title={t('dashboard.loadFailedTitle')} data-testid="dashboard-load-failed">
                    {t('dashboard.loadFailed')}
                </Alert>
            )}

            <SimpleGrid cols={{ base: 1, xs: 2, md: 4 }} spacing="md">
                <StatCard
                    label={t('dashboard.stats.workflows')}
                    value={workflowsUnavailable || workflowsPending ? '—' : workflows.length}
                    icon={IconTopologyRing}
                    accent="blue"
                    hint={workflowsUnavailable ? t('dashboard.hints.unavailable') : workflowsPending ? t('common.loading')
                        : t('dashboard.hints.workflows', { count: publishedWorkflows })}
                />
                <StatCard
                    label={t('dashboard.stats.published')}
                    // Carregando também é "—", como o cartão Fluxos ao lado: "0" afirmava que nada está publicado
                    // (RCHFLW-284).
                    value={workflowsUnavailable || workflowsPending ? '—' : publishedWorkflows}
                    icon={IconBolt}
                    accent="teal"
                    hint={t('dashboard.hints.published')}
                />
                <StatCard
                    label={t('dashboard.stats.failedRuns')}
                    value={unavailable ? '—' : failedRuns}
                    color={!unavailable && failedRuns > 0 ? 'red' : undefined}
                    icon={IconAlertTriangle}
                    accent="rose"
                    hint={unavailable ? t('dashboard.hints.unavailable') : failedRuns > 0
                        ? t('dashboard.hints.failedRuns', { count: RECENT_EXECUTIONS_LIMIT })
                        : t('dashboard.hints.failedNone')}
                />
                <StatCard
                    label={t('dashboard.stats.pendingApprovals')}
                    value={pendingApprovals ?? '—'}
                    color={pendingApprovals ? 'orange' : undefined}
                    icon={IconShieldCheck}
                    accent="amber"
                    hint={pendingApprovals === null ? t('dashboard.hints.unavailable') : t('dashboard.hints.pendingApprovals')}
                />
            </SimpleGrid>

            <SectionCard
                flush
                icon={IconPlayerPlay}
                accent="violet"
                title={t('dashboard.recentExecutions')}
                description={t('dashboard.recentExecutionsHint')}
                actions={
                    <Button variant="subtle" size="xs" rightSection={<IconArrowRight size={14} />}
                            onClick={() => navigate('/executions')}>
                        {t('dashboard.seeAll')}
                    </Button>
                }
            >
                <VxTable
                    legenda={t('dashboard.recentExecutions')}
                    records={(unavailable ? [] : recent) as unknown as Record<string, unknown>[]}
                    columns={colunas}
                    loading={loading && executions.length === 0}
                    onRowClick={(r) => navigate(`/executions/${r.id}`)}
                    emptyMessage={unavailable ? t('dashboard.hints.unavailable') : t('executions.empty')}
                    emptyIcon={<IconPlayerPlay />}
                    emptyAccent="violet"
                    emptyAction={unavailable ? undefined : (
                        <Button variant="light" size="xs" onClick={() => navigate('/workflows')}>
                            {t('executions.emptyCta')}
                        </Button>
                    )}
                    testid="dashboard-recent"
                    rowTestId={(r) => `exec-row-${r.id}`}
                />
            </SectionCard>

            <Stack gap="xs">
                <Text size="xs" fw={600} c="dimmed" tt="uppercase" style={{ letterSpacing: '0.06em' }}>
                    {t('dashboard.quickActions')}
                </Text>
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
                    <OptionCard
                        icon={<IconTopologyRing size={20} />}
                        color="archBlue"
                        title={t('dashboard.shortcuts.workflows')}
                        description={workflowsUnavailable ? t('dashboard.hints.unavailable')
                            : workflowsPending ? t('common.loading')
                            : t('dashboard.shortcuts.workflowsHint', { count: workflows.length })}
                        onClick={() => navigate('/workflows')}
                        testId="dashboard-workflows"
                    />
                    <OptionCard
                        icon={<IconShieldCheck size={20} />}
                        color="orange"
                        title={t('dashboard.shortcuts.approvals')}
                        description={pendingApprovals === null ? t('dashboard.hints.unavailable')
                            : pendingApprovals === undefined ? t('common.loading')
                            : t('dashboard.shortcuts.approvalsHint', { count: pendingApprovals })}
                        onClick={() => navigate('/approvals')}
                        testId="dashboard-approvals"
                    />
                </SimpleGrid>
            </Stack>
        </Stack>
    );
}
