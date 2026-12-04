import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useWorkflowStore } from '../stores/workflow-store';
import { useTranslation } from 'react-i18next';
import {
    ActionIcon,
    Alert,
    Badge,
    Button,
    Code,
    Group,
    Paper,
    SimpleGrid,
    Stack,
    Text,
    Tooltip, Loader,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
    IconAlertCircle,
    IconAlertTriangle,
    IconArrowRight,
    IconBraces,
    IconCategory,
    IconCheck,
    IconCopy,
    IconGauge,
    IconInfoCircle,
    IconListNumbers,
    IconRocket,
    IconStack2,
    IconTemplate,
    IconVariable,
} from '@tabler/icons-react';
import { templateApi } from '../services/template-api';
import type { WorkflowTemplate } from '../data/templates';
import { PageHeader } from '../components/PageHeader';
import { SectionCard } from '../components/SectionCard';
import { StatCard } from '../components/admin/StatCard';
import EmptyState from '../components/EmptyState';
import {
    categoriaVisivel, nomeDaCopia, roteadoresSemConfiguracao, rotuloDaComplexidade, textosDoModelo,
} from '../components/templates/categoria';
import { workflowApi } from '../services/api';
import { NODE_CATEGORIES } from '../components/FlowCanvas/constants';
import { canvasToDocumentSteps } from '../components/FlowCanvas/workflowSerde';
import { usePermissions } from '../lib/permissions';
import { TemplateInstallModal } from '../components/templates/TemplateInstallModal';
import { PermissionTooltip } from '../components/PermissionTooltip';

export default function TemplateDetailPage() {
    const { id } = useParams<{ id: string }>();
    const navigate = useNavigate();
    const { t } = useTranslation();
    // RCHFLW-74: usar o template cria um fluxo (workflow:create).
    const canCreate = usePermissions()('workflow:create');
    const [template, setTemplate] = useState<WorkflowTemplate | undefined>(() =>
        id ? templateApi.get(id) : undefined,
    );
    const [cloning, setCloning] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [installOpen, setInstallOpen] = useState(false);
    const [installing, setInstalling] = useState(false);
    const [installError, setInstallError] = useState<string | null>(null);
    // Enquanto o catálogo carrega, não é "não encontrado" (QA8 KN-18: a mensagem piscava a cada F5 e, com a rede
    // lenta, ficava na tela até a resposta).
    const [catalogLoading, setCatalogLoading] = useState(() => !(id && templateApi.get(id)));

    // If the user navigated directly to the detail url without hitting the
    // list first the cache may be cold — kick off a preload and update. Roda
    // mesmo com o template já em mãos: o síncrono pode ser a cópia do pacote,
    // sem a versão do backend nem a marcação de nós sem executor.
    useEffect(() => {
        if (!id) return;
        let cancelled = false;
        templateApi
            .list()
            .then(() => {
                const loaded = templateApi.get(id);
                if (!cancelled && loaded) setTemplate(loaded);
            })
            .catch(() => {
                /* fallback already used */
            })
            .finally(() => { if (!cancelled) setCatalogLoading(false); });
        return () => {
            cancelled = true;
        };
    }, [id]);

    if (!template && catalogLoading) {
        return (
            <Stack p="md" gap="lg" data-testid="template-detail-loading">
                <PageHeader icon={IconTemplate} accent="blue" title={t('templates.title')}
                            backTo="/templates" backLabel={t('templates.detail.back')} />
                <Paper withBorder p="xl"><Group justify="center"><Loader size="sm" /></Group></Paper>
            </Stack>
        );
    }

    if (!template) {
        return (
            <Stack p="md" gap="lg">
                <PageHeader
                    icon={IconTemplate}
                    accent="blue"
                    title={t('templates.title')}
                    backTo="/templates"
                    backLabel={t('templates.detail.back')}
                />
                <Paper withBorder>
                    <EmptyState
                        icon={<IconAlertCircle />}
                        accent="rose"
                        title={t('templates.detail.notFound')}
                        description={t('templates.detail.notFoundHint')}
                        actionLabel={t('templates.detail.back')}
                        onAction={() => navigate('/templates')}
                    />
                </Paper>
            </Stack>
        );
    }

    const cat = categoriaVisivel(template.category, t);
    const textos = textosDoModelo(template, t);
    const steps = template.steps ?? [];
    const variables = Object.entries(template.variables ?? {});
    const unsupported = template.unsupportedNodeTypes ?? [];
    const unsupportedSet = new Set(unsupported);
    const unverified = template.unsupportedNodeTypes === undefined && steps.length > 0;
    const roteadores = roteadoresSemConfiguracao(steps);
    const stepUnsupported = (s: { componentId?: string; type?: string }) =>
        unsupportedSet.has((s.componentId || s.type || '').toLowerCase());
    // O bloco convida a colar: precisa ser o documento canônico (config em `configuration`, arestas
    // dentro de cada passo), o mesmo que o clone grava. O formato do template, com `connections` no
    // topo, não é lido por ninguém — colado, abria e executava sem arestas (RCHFLW-45).
    const workflowJson = JSON.stringify(
        { steps: canvasToDocumentSteps(steps, template.connections ?? []) }, null, 2);

    // Template do backend (SPI): vai pelo /install, o único caminho que aplica os parâmetros; o clone gravava o grafo
    // resolvido com os defaults e o knowledgeBaseId ficava vazio (RCHFLW-204). Os locais seguem pelo clone.
    const installable = Array.isArray(template.parameters);

    // Os nomes que já existem, para a cópia não repetir um. Sem a lista (falha ao ler), a cópia sai com o primeiro
    // nome — o mesmo conselho best-effort do aviso de nome repetido do editor.
    const copyName = async () => {
        const existentes = await workflowApi.list().then((ws) => ws.map((w) => w.name ?? ''), () => []);
        return nomeDaCopia(textos.nome, existentes, t);
    };

    // A mensagem diz o caminho que criou o fluxo: "clonado" no clone; no install foi o servidor, com os parâmetros
    // do formulário (RCHFLW-204).
    const opened = (name: string, workflowId: string, messageKey: string) => {
        notifications.show({
            title: t('templates.detail.created'),
            message: t(messageKey, { name }),
            color: 'teal',
            icon: <IconCheck size={16} />,
        });
        navigate(`/editor/${workflowId}`);
    };

    const handleClone = async () => {
        setCloning(true);
        setError(null);
        try {
            const name = await copyName();
            // A descrição do fluxo novo é o resumo do modelo no idioma da tela, como o nome: ia o do pacote, em
            // inglês, e a lista de fluxos em português o mostrava assim (RCHFLW-300).
            const created = await templateApi.clone(template.id, { name, description: textos.resumo });
            opened(name, created.id, 'templates.detail.createdMsg');
            // O fluxo novo entra na lista que o copiloto e a busca leem (RCHFLW-208).
            useWorkflowStore.getState().fetchWorkflows({ force: true }).catch(() => { /* a lista segue a anterior */ });
        } catch (e) {
            setError(e instanceof Error ? e.message : t('templates.detail.cloneFailed'));
        } finally {
            setCloning(false);
        }
    };

    const handleInstall = async (parameters: Record<string, unknown>) => {
        setInstalling(true);
        setInstallError(null);
        try {
            const name = await copyName();
            // Sem a descrição, o servidor gravava "Customer Support workflow created from template" (RCHFLW-300).
            const installed = await templateApi.install(template.id, { name, parameters, description: textos.resumo });
            setInstallOpen(false);
            // O fluxo novo entra na lista que o copiloto e a busca leem (RCHFLW-208).
            useWorkflowStore.getState().fetchWorkflows({ force: true }).catch(() => { /* a lista segue a anterior */ });
            opened(name, installed.workflowId, 'templates.install.createdMsg');
            // O servidor verifica o grafo já com os parâmetros escolhidos; se ainda sobrou nó sem executor, a lista
            // dele é a que vale — antes era descartada aqui e o aviso não aparecia em lugar nenhum (RCHFLW-204).
            const gaps = installed.unsupportedNodeTypes ?? [];
            if (gaps.length > 0) {
                notifications.show({
                    title: t('templates.detail.unsupportedTitle'),
                    message: t('templates.install.unsupportedMsg', { types: gaps.join(', ') }),
                    color: 'orange',
                    icon: <IconAlertTriangle size={16} />,
                    autoClose: false,
                });
            }
        } catch (e) {
            // A mensagem do servidor (ex.: 400 "Required parameter ... is missing") fica no formulário, aberto.
            setInstallError(e instanceof Error ? e.message : t('templates.install.failed'));
        } finally {
            setInstalling(false);
        }
    };

    const handleUse = () => {
        if (!installable) {
            void handleClone();
            return;
        }
        setInstallError(null);
        setInstallOpen(true);
    };

    return (
        <Stack p="md" gap="lg">
            <PageHeader
                icon={IconTemplate}
                accent={cat.accent}
                title={textos.nome}
                subtitle={textos.resumo}
                breadcrumbs={[{ label: t('templates.title'), to: '/templates' }, { label: textos.nome }]}
                // Sem workflow:create o botão fica cinza com a permissão que falta, como em Conhecimento — antes
                // sumia e o cabeçalho não explicava nada (QA8 RCHFLW-254). O servidor recusa do mesmo jeito.
                actions={
                    <PermissionTooltip missing={canCreate ? null : 'workflow:create'}>
                        <Button
                            leftSection={<IconRocket size={16} />}
                            onClick={handleUse}
                            loading={cloning || installing}
                            // Sem passos o clone seria um fluxo vazio — não oferecer o que não entrega.
                            disabled={!canCreate || steps.length === 0}
                            data-testid="template-clone"
                        >
                            {t('templates.detail.use')}
                        </Button>
                    </PermissionTooltip>
                }
            />

            {installable && (
                <TemplateInstallModal
                    opened={installOpen}
                    onClose={() => setInstallOpen(false)}
                    parameters={template.parameters}
                    submitting={installing}
                    error={installError}
                    onSubmit={(parameters) => void handleInstall(parameters)}
                />
            )}

            {unsupported.length > 0 && (
                <Alert color="orange" variant="light" icon={<IconAlertTriangle size={16} />}
                       title={t('templates.detail.unsupportedTitle')} data-testid="template-unsupported">
                    {t('templates.detail.unsupportedHint', { types: unsupported.join(', ') })}
                </Alert>
            )}

            {roteadores.length > 0 && (
                <Alert color="yellow" variant="light" icon={<IconAlertTriangle size={16} />}
                       title={t('templates.detail.routersTitle')} data-testid="template-routers-unconfigured">
                    {t('templates.detail.routersHint', {
                        routers: roteadores
                            .map((r) => `"${r.label}" → ${r.campos.map((c) => t(c)).join(', ')}`)
                            .join('; '),
                    })}
                </Alert>
            )}

            {unverified && (
                <Alert color="gray" variant="light" icon={<IconAlertTriangle size={16} />}
                       title={t('templates.detail.unverifiedTitle')} data-testid="template-unverified">
                    {t('templates.detail.unverifiedHint')}
                </Alert>
            )}

            {error && (
                <Alert color="red" variant="light" icon={<IconAlertCircle size={16} />}>
                    {error}
                </Alert>
            )}

            <SimpleGrid cols={{ base: 1, xs: 2, md: 4 }} spacing="md">
                <StatCard label={t('templates.detail.stats.steps')} value={steps.length} icon={IconStack2}
                          accent="blue"
                          hint={steps.length > 0 ? t('templates.detail.hints.steps') : t('templates.stepsServer')} />
                <StatCard label={t('templates.detail.stats.category')} value={<Text component="span" fz={20} fw={700}>{cat.rotulo}</Text>}
                          icon={IconCategory} accent={cat.accent} hint={t('templates.detail.hints.category')} />
                <StatCard label={t('templates.detail.stats.complexity')}
                          value={<Text component="span" fz={20} fw={700}>{rotuloDaComplexidade(template.complexity, t)}</Text>}
                          icon={IconGauge} accent="amber" hint={t('templates.detail.hints.complexity')} />
                <StatCard label={t('templates.detail.stats.variables')} value={variables.length} icon={IconVariable}
                          accent="violet" hint={t('templates.detail.hints.variables')} />
            </SimpleGrid>

            <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="md">
                <SectionCard icon={IconInfoCircle} accent="blue" title={t('templates.detail.about')}>
                    <Stack gap="md">
                        <Text size="sm" style={{ whiteSpace: 'pre-wrap' }} lh={1.6}>
                            {textos.descricao}
                        </Text>
                        {(template.tags ?? []).length > 0 && (
                            <Group gap={6}>
                                <Badge size="sm" variant="dot" color={cat.cor}>{cat.rotulo}</Badge>
                                {(template.tags ?? []).map((tag) => (
                                    <Badge key={tag} size="sm" variant="outline" color="gray">
                                        {tag}
                                    </Badge>
                                ))}
                            </Group>
                        )}
                    </Stack>
                </SectionCard>

                <SectionCard
                    icon={IconListNumbers}
                    accent="violet"
                    title={t('templates.detail.pipeline', { count: steps.length })}
                    description={t('templates.detail.pipelineHint')}
                >
                    {steps.length === 0 ? (
                        <EmptyState compact icon={<IconStack2 />} accent="violet"
                                    title={t('templates.detail.noSteps')}
                                    description={t('templates.detail.noStepsHint')} />
                    ) : (
                        <Stack gap={6}>
                            {steps.map((s, idx) => (
                                <Group key={s.id} gap="sm" wrap="nowrap" px="sm" py={8}
                                       style={{ borderRadius: 10, background: 'var(--table-head-bg)',
                                           border: '1px solid var(--surface-border)' }}>
                                    <Badge size="md" variant="light" color="gray" radius="sm" w={30} px={0}
                                           style={{ flexShrink: 0 }}>
                                        {idx + 1}
                                    </Badge>
                                    <Text size="sm" fw={500} style={{ flex: 1, minWidth: 0 }} truncate>
                                        {s.label}
                                    </Text>
                                    {stepUnsupported(s) && (
                                        <Badge size="xs" color="orange" variant="light" style={{ flexShrink: 0 }}
                                               data-testid={`template-step-unsupported-${s.id}`}>
                                            {t('templates.detail.unsupportedStep')}
                                        </Badge>
                                    )}
                                    <Badge size="xs" variant="dot" color={categoryColor(s.category)}
                                           style={{ flexShrink: 0 }}>
                                        {t(`categories.${s.category}`, { defaultValue: NODE_CATEGORIES[s.category]?.label ?? s.category })}
                                    </Badge>
                                </Group>
                            ))}
                        </Stack>
                    )}
                </SectionCard>

                {variables.length > 0 && (
                    <SectionCard icon={IconVariable} accent="amber" title={t('templates.detail.variables')}
                                 description={t('templates.detail.variablesHint')}>
                        <Stack gap={6}>
                            {variables.map(([k, v]) => (
                                <Group key={k} gap="sm" wrap="nowrap">
                                    <Code>{`{{${k}}}`}</Code>
                                    <IconArrowRight size={13} style={{ color: 'var(--mantine-color-dimmed)', flexShrink: 0 }} />
                                    <Text size="sm">{v}</Text>
                                </Group>
                            ))}
                        </Stack>
                    </SectionCard>
                )}

                <SectionCard
                    icon={IconBraces}
                    accent="slate"
                    title={t('templates.detail.workflowJson')}
                    description={t('templates.detail.workflowJsonHint')}
                    actions={
                        <Tooltip label={t('templates.detail.copy')}>
                            <ActionIcon
                                variant="subtle"
                                color="gray"
                                aria-label={t('templates.detail.copy')}
                                onClick={() => {
                                    navigator.clipboard.writeText(workflowJson);
                                    notifications.show({
                                        title: t('templates.detail.copied'),
                                        message: t('templates.detail.copiedMsg'),
                                        color: 'teal',
                                    });
                                }}
                            >
                                <IconCopy size={16} />
                            </ActionIcon>
                        </Tooltip>
                    }
                >
                    <Code block style={{ maxHeight: 280, overflow: 'auto', fontSize: 11 }}
                          data-testid="template-workflow-json">
                        {workflowJson}
                    </Code>
                </SectionCard>
            </SimpleGrid>
        </Stack>
    );
}

function categoryColor(category: keyof typeof NODE_CATEGORIES): string {
    switch (category) {
        case 'agent':
            return 'blue';
        case 'control':
            return 'grape';
        case 'data':
            return 'teal';
        case 'tool':
            return 'red';
        case 'vector':
            return 'orange';
        case 'io':
            return 'gray';
        default:
            return 'gray';
    }
}
