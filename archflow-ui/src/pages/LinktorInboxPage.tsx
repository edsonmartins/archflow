import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
    Alert, Badge, Button, Group, Paper, SimpleGrid, Skeleton, Stack, Tabs, Text, ThemeIcon,
} from '@mantine/core'
import {
    IconAddressBook, IconBroadcast, IconCircleCheck, IconHeadset, IconInbox, IconMessages, IconRefresh,
    IconMessageCircle, IconPlugConnectedX, IconAlertCircle,
} from '@tabler/icons-react'
import {
    conversaEncerrada,
    linktorDesligado,
    linktorInboxApi,
    mensagemDoErroDoLinktor,
    type CanalDoInbox,
    type ConversaDoInbox,
    type LinktorContact,
} from '../services/linktor-inbox-api'
import { formatInstant } from '../lib/format'
import { PageHeader } from '../components/PageHeader'
import { SectionCard } from '../components/SectionCard'
import { StatCard } from '../components/admin/StatCard'
import EmptyState from '../components/EmptyState'
import { VxTable, colunaApagada, colunaDupla, colunaStatus, type Registro, type VxColumn } from '../components/VTable'
import { canalDoLinktor } from '../components/linktor/canal'

/** Status do Linktor: open, pending, resolved, closed. */
const statusColor = (s: string) => (conversaEncerrada(s) ? 'green' : s === 'pending' ? 'blue' : 'yellow')
/** A tabela entrega o registro genérico; as linhas já vêm traduzidas pela camada de serviço. */
const conversa = (r: Registro) => r as unknown as ConversaDoInbox

/**
 * Admin inbox proxying Linktor conversations / contacts / channels.
 * Acts as a lightweight read surface: clicking a conversation opens
 * the detail page where the admin can reply or trigger a human
 * handoff.
 *
 * <p>Errors from Linktor surface as banners rather than exceptions so
 * a misconfiguration is obvious to the operator without crashing the
 * page.</p>
 */
/** A lista de conversas se atualiza sozinha neste ritmo (RCHFLW-217). */
export const INBOX_POLL_MS = 10_000

export default function LinktorInboxPage() {
    const { t, i18n } = useTranslation()
    const locale = i18n.resolvedLanguage ?? i18n.language
    const navigate = useNavigate()
    const [tab, setTab]               = useState<'conversations' | 'contacts' | 'channels'>('conversations')
    const [conversations, setC]       = useState<ConversaDoInbox[]>([])
    const [contacts, setContacts]     = useState<LinktorContact[]>([])
    const [channels, setChannels]     = useState<CanalDoInbox[]>([])
    const [loading, setLoading]       = useState(true)
    // O erro capturado, não a frase: a tela decide pelo código/status do Linktor e traduz (QA8).
    const [error, setError]           = useState<unknown>(null)

    const reload = async (which: typeof tab) => {
        setLoading(true); setError(null)
        try {
            if (which === 'conversations') setC(await linktorInboxApi.listConversations())
            if (which === 'contacts')      setContacts(await linktorInboxApi.listContacts())
            if (which === 'channels')      setChannels(await linktorInboxApi.listChannels())
        } catch (e) {
            setError(e ?? new Error())
        } finally {
            setLoading(false)
        }
    }

    useEffect(() => { reload(tab) }, [tab]) // eslint-disable-line react-hooks/exhaustive-deps

    // A lista só carregava ao abrir e ao trocar de aba: a conversa nova do WhatsApp só aparecia no Atualizar
    // (RCHFLW-217). Na aba Conversas, relê em segundo plano, como a fila de aprovações — sem o carregando, e uma
    // falha não apaga a lista. Contatos e canais quase não mudam; seguem no Atualizar. Com a aba do navegador
    // escondida, não relê — volta a ler no próximo ciclo depois que ela reaparece.
    useEffect(() => {
        if (tab !== 'conversations') return
        let cancelled = false
        const poll = setInterval(() => {
            if (document.visibilityState === 'hidden') return
            linktorInboxApi.listConversations()
                // Leu: a falha de antes (da carga ou do Atualizar) já não vale — o alerta sai e a tabela volta
                // (QA8: os cartões mostravam números e a tabela seguia vazia, com o alerta vermelho).
                .then(rows => { if (!cancelled) { setC(rows); setError(null) } })
                .catch(() => { /* a próxima leitura tenta de novo */ })
        }, INBOX_POLL_MS)
        return () => { cancelled = true; clearInterval(poll) }
    }, [tab])

    const counts = useMemo(() => {
        // "Atribuída" não é status no Linktor: é a conversa ainda em andamento com um usuário atribuído.
        const abertas = conversations.filter(c => !conversaEncerrada(c.status))
        return {
            open: abertas.filter(c => !c.atribuidaA).length,
            assigned: abertas.filter(c => c.atribuidaA).length,
            resolved: conversations.length - abertas.length,
        }
    }, [conversations])

    const colunasConversas = useMemo((): VxColumn[] => [
        colunaDupla(
            { field: 'contato', title: t('linktor.inbox.columns.contact'), width: 240 },
            (r) => conversa(r).contato ?? '—',
            (r) => conversa(r).id.slice(0, 10),
        ),
        { field: 'ultimaMensagem', title: t('linktor.inbox.columns.lastMessage'), width: 'auto', minWidth: 260,
          fieldFormat: (r) => conversa(r).ultimaMensagem ?? '—' },
        colunaStatus(
            { field: 'status', title: t('linktor.inbox.columns.status'), width: 150,
              fieldFormat: (r) => {
                  const s = conversa(r).status
                  return t(`linktor.status.${s}`, { defaultValue: s })
              } },
            (r) => statusColor(conversa(r).status),
        ),
        colunaStatus(
            { field: 'canalNome', title: t('linktor.inbox.columns.channel'), width: 180,
              fieldFormat: (r) => conversa(r).canalNome ?? conversa(r).canalTipo ?? '—' },
            (r) => canalDoLinktor(conversa(r).canalTipo).color,
        ),
        { field: 'naoLidas', title: t('linktor.inbox.columns.unread'), width: 110,
          fieldFormat: (r) => String(conversa(r).naoLidas) },
        colunaApagada({ field: 'atualizadaEm', title: t('linktor.inbox.columns.updated'), width: 210,
          fieldFormat: (r) => formatInstant(conversa(r).atualizadaEm, locale) }),
    ], [t, locale])

    const colunasContatos = useMemo((): VxColumn[] => [
        colunaDupla(
            { field: 'name', title: t('linktor.inbox.columns.name'), width: 'auto', minWidth: 260 },
            (r) => String(r.name ?? '—'),
            (r) => (r.email ? String(r.email) : undefined),
        ),
        colunaApagada({ field: 'phone', title: t('linktor.inbox.columns.phone'), width: 180,
          fieldFormat: (r) => String(r.phone ?? '—') }),
        { field: 'tags', title: t('linktor.inbox.columns.tags'), width: 260,
          fieldFormat: (r) => (Array.isArray(r.tags) ? (r.tags as unknown[]).map(String).join(' · ') : '') },
    ], [t])

    const conversationsLabel = t('linktor.inbox.tabs.conversations', { count: conversations.length })

    return (
        <Stack gap="lg" p="md" data-testid="linktor-inbox">
            <PageHeader
                icon={IconInbox}
                accent="teal"
                title={t('linktor.inbox.title')}
                subtitle={t('linktor.inbox.subtitle')}
                actions={
                    <Button variant="default" leftSection={<IconRefresh size={16} />} onClick={() => reload(tab)}>
                        {t('common.refresh')}
                    </Button>
                }
            />

            {error != null && (
                // O backend responde `{"error":"..."}`: mostra só a frase. Integração desligada não é falha —
                // é um aviso neutro com o atalho para ligá-la.
                linktorDesligado(error) ? (
                    <Alert color="blue" variant="light" icon={<IconPlugConnectedX size={18} />}
                           title={t('linktor.inbox.disabledTitle')} data-testid="linktor-inbox-error">
                        <Group justify="space-between" wrap="wrap" gap="sm">
                            <Text size="sm">{t('linktor.inbox.disabledBody')}</Text>
                            <Button size="xs" variant="light" onClick={() => navigate('/admin/linktor')}>
                                {t('linktor.inbox.openConfig')}
                            </Button>
                        </Group>
                    </Alert>
                ) : (
                    <Alert color="red" variant="light" icon={<IconAlertCircle size={18} />}
                           title={t('linktor.config.title')} data-testid="linktor-inbox-error">
                        {mensagemDoErroDoLinktor(error)}
                    </Alert>
                )
            )}

            <SimpleGrid cols={{ base: 1, xs: 2, md: 4 }} spacing="md">
                <StatCard label={t('linktor.inbox.stats.total')} value={conversations.length}
                          icon={IconMessages} accent="teal" hint={t('linktor.inbox.stats.totalHint')} />
                <StatCard label={t('linktor.inbox.stats.open')} value={counts.open}
                          color={counts.open > 0 ? 'orange' : undefined}
                          icon={IconMessageCircle} accent="amber" hint={t('linktor.inbox.stats.openHint')} />
                <StatCard label={t('linktor.inbox.stats.assigned')} value={counts.assigned}
                          icon={IconHeadset} accent="blue" hint={t('linktor.inbox.stats.assignedHint')} />
                <StatCard label={t('linktor.inbox.stats.resolved')} value={counts.resolved}
                          icon={IconCircleCheck} accent="green" hint={t('linktor.inbox.stats.resolvedHint')} />
            </SimpleGrid>

            <Tabs value={tab} onChange={v => setTab((v as typeof tab) ?? 'conversations')}>
                <Tabs.List>
                    <Tabs.Tab value="conversations" leftSection={<IconMessages size={15} />}>{conversationsLabel}</Tabs.Tab>
                    <Tabs.Tab value="contacts" leftSection={<IconAddressBook size={15} />}>{t('linktor.inbox.tabs.contacts')}</Tabs.Tab>
                    <Tabs.Tab value="channels" leftSection={<IconBroadcast size={15} />}>{t('linktor.inbox.tabs.channels')}</Tabs.Tab>
                </Tabs.List>
            </Tabs>

            {tab === 'conversations' && (
                <SectionCard flush icon={IconMessages} accent="teal"
                             title={t('linktor.inbox.conversationsTitle')}
                             description={t('linktor.inbox.conversationsHint')}>
                    <VxTable
                        legenda={t('linktor.inbox.conversationsTitle')}
                        records={error != null ? [] : conversations}
                        columns={colunasConversas}
                        rowHeight={58}
                        loading={loading}
                        onRowClick={(r) => navigate(`/admin/linktor/inbox/${encodeURIComponent(r.id)}`)}
                        emptyMessage={t('linktor.inbox.emptyConversations')}
                        emptyDescription={t('linktor.inbox.emptyConversationsHint')}
                        emptyIcon={<IconMessages />}
                        emptyAccent="teal"
                        testid="lk-conversations"
                        rowTestId={(r) => `lk-conv-${r.id}`}
                    />
                </SectionCard>
            )}

            {tab === 'contacts' && (
                <SectionCard flush icon={IconAddressBook} accent="teal"
                             title={t('linktor.inbox.tabs.contacts')}
                             description={t('linktor.inbox.contactsHint')}>
                    <VxTable
                        legenda={t('linktor.inbox.tabs.contacts')}
                        records={error != null ? [] : contacts}
                        columns={colunasContatos}
                        rowHeight={58}
                        loading={loading}
                        emptyMessage={t('linktor.inbox.emptyContacts')}
                        emptyIcon={<IconAddressBook />}
                        emptyAccent="teal"
                        testid="lk-contacts"
                    />
                </SectionCard>
            )}

            {tab === 'channels' && (
                loading ? (
                    <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
                        {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} height={84} radius="md" />)}
                    </SimpleGrid>
                ) : channels.length === 0 ? (
                    <Paper withBorder>
                        <EmptyState icon={<IconBroadcast />} accent="teal" title={t('linktor.inbox.emptyChannels')}
                                    description={t('linktor.inbox.emptyChannelsHint')} />
                    </Paper>
                ) : (
                    <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
                        {channels.map(ch => {
                            const type = ch.tipo
                            // connection_status do Linktor: connected, connecting, disconnected, error.
                            const status = ch.conexao ?? ''
                            const { icon: Icon, color } = canalDoLinktor(type)
                            const up = status === 'connected'
                            return (
                                <Paper key={ch.id} withBorder p="md">
                                    <Group gap="md" wrap="nowrap">
                                        <ThemeIcon size={42} radius="md" variant="light" color={color} aria-hidden>
                                            <Icon size={22} />
                                        </ThemeIcon>
                                        <Stack gap={4} style={{ minWidth: 0, flex: 1 }}>
                                            <Text fw={600} truncate>{ch.nome}</Text>
                                            <Group gap={6}>
                                                {type && <Badge size="xs" variant="light" color={color} radius="sm">{type}</Badge>}
                                                {status && (
                                                    <Badge size="xs" variant="dot" color={up ? 'green' : 'gray'} radius="sm"
                                                           data-testid="lk-channel-status" data-status={status}>
                                                        {/* Valor cru do Linktor (connected…) aparecia em inglês (QA8). */}
                                                        {t(`linktor.inbox.channelStatus.${status}`, { defaultValue: status })}
                                                    </Badge>
                                                )}
                                            </Group>
                                        </Stack>
                                    </Group>
                                </Paper>
                            )
                        })}
                    </SimpleGrid>
                )
            )}
        </Stack>
    )
}
