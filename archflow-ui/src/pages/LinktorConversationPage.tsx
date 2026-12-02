import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
    Alert, Anchor, Badge, Box, Button, Group, NativeSelect, Paper, SimpleGrid, Skeleton, Stack, Text, Textarea, TextInput,
    ThemeIcon,
} from '@mantine/core'
import {
    IconAlertTriangle, IconArrowLeft, IconCheck, IconChecks, IconCircleCheck, IconClock, IconHeadset, IconInfoCircle,
    IconMessages, IconPlugConnectedX, IconRobot, IconSend, IconUser, IconUserShare,
} from '@tabler/icons-react'
import { notifications } from '@mantine/notifications'
import {
    conversaEncerrada,
    linktorDesligado,
    linktorInboxApi,
    linktorRecusouCredenciais,
    linktorRecusouListarUsuarios,
    mensagemDoErroDoLinktor,
    operadorAtivo,
    type ConversaDoInbox,
    type MensagemDoInbox,
    type OperadorDoLinktor,
} from '../services/linktor-inbox-api'
import { mensagemDoErro } from '../lib/errorMessage'
import { confirmAction } from '../lib/confirm'
import { useIsAdmin } from '../lib/permissions'
import { PermissionTooltip } from '../components/PermissionTooltip'
import { formatInstant } from '../lib/format'
import { PageHeader } from '../components/PageHeader'
import { SectionCard } from '../components/SectionCard'
import EmptyState from '../components/EmptyState'
import { Meta } from '../components/Meta'
import { canalDoLinktor } from '../components/linktor/canal'

/**
 * Detail view of a single Linktor conversation.
 *
 * <p>Lets the admin read the message history, send a reply (posting
 * via the inbox backend which in turn calls Linktor's
 * {@code POST /conversations/:id/messages}), assign the conversation
 * to a human operator, or mark it resolved.</p>
 */
/** Uma conversa ao vivo: a resposta do cliente aparece em poucos segundos (RCHFLW-217). */
export const CONVERSATION_POLL_MS = 5_000

export default function LinktorConversationPage() {
    const { t, i18n } = useTranslation()
    // /api/admin/linktor/** fala com o Linktor usando a chave guardada: o servidor exige o papel ADMIN
    // (QA2 RCHFLW-137). Responder, resolver e atribuir ficam desabilitados para quem não o tem.
    const isAdmin = useIsAdmin()
    const missing = isAdmin ? null : 'ADMIN' as const
    const locale = i18n.resolvedLanguage ?? i18n.language
    const { id = '' } = useParams()
    const navigate = useNavigate()
    const [conv, setConv]         = useState<ConversaDoInbox | null>(null)
    const [messages, setMessages] = useState<MensagemDoInbox[]>([])
    const [loading, setLoading]   = useState(true)
    // O erro capturado: o aviso decide pelo código/status do Linktor e traduz (QA8).
    const [error, setError]       = useState<unknown>(null)
    const [draft, setDraft]       = useState('')
    const [assignee, setAssignee] = useState('')
    const [busy, setBusy]         = useState(false)
    // Quem pode receber a conversa: os usuários do Linktor. O Linktor atribui por user_id (um UUID), então
    // a lista é o caminho normal; o campo de id só aparece quando a lista não veio, e a tela diz por quê.
    const [operadores, setOperadores] = useState<OperadorDoLinktor[] | null>(null)
    // 'recusado' = a chave autentica mas não tem papel admin/owner (403); 'credenciais' = o Linktor não
    // aceitou a chave (401). Outra string é a mensagem de uma falha qualquer.
    const [operadoresFalha, setOperadoresFalha] = useState<'recusado' | 'credenciais' | string | null>(null)
    // Estado de conexão dos canais (RCHFLW-249): com a ponte do WhatsApp parada, a tela aceitava a resposta e a deixava
    // "Enviando" para sempre, sem dizer que o canal estava fora. Falha ao ler os canais: sem aviso (não inventa).
    const [conexoes, setConexoes] = useState<Record<string, string | null>>({})
    useEffect(() => {
        linktorInboxApi.listChannels()
            .then(cs => setConexoes(Object.fromEntries(cs.map(c => [c.id, c.conexao]))))
            .catch(() => {})
    }, [])
    // Agora, para medir há quanto tempo uma mensagem está pendente; atualiza com a releitura da conversa.
    const [agora, setAgora] = useState(() => Date.now())
    useEffect(() => { setAgora(Date.now()) }, [messages])

    const load = async () => {
        setLoading(true); setError(null)
        try {
            const [c, ms] = await Promise.all([
                linktorInboxApi.getConversation(id),
                linktorInboxApi.listMessages(id),
            ])
            setConv(c); setMessages(ms)
        } catch (e) {
            setError(e ?? new Error())
        } finally {
            setLoading(false)
        }
    }
    useEffect(() => { load() }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

    // A conversa só carregava ao abrir: a resposta do cliente no WhatsApp chegava ao Linktor e quem atendia não a
    // via sem clicar em Atualizar (RCHFLW-217). Relê em segundo plano, como a fila de aprovações: sem o carregando,
    // e uma falha não apaga o que está na tela — quem diz o erro é o Atualizar. O rascunho da resposta fica intacto.
    // Com a aba do navegador escondida, não relê.
    useEffect(() => {
        let cancelled = false
        const poll = setInterval(() => {
            if (document.visibilityState === 'hidden') return
            Promise.all([linktorInboxApi.getConversation(id), linktorInboxApi.listMessages(id)])
                .then(([c, ms]) => { if (!cancelled) { setConv(c); setMessages(ms) } })
                .catch(() => { /* a próxima leitura tenta de novo */ })
        }, CONVERSATION_POLL_MS)
        return () => { cancelled = true; clearInterval(poll) }
    }, [id])

    useEffect(() => {
        linktorInboxApi.listUsers()
            .then(us => { setOperadores(us); setOperadoresFalha(null) })
            .catch(e => {
                setOperadores(null)
                setOperadoresFalha(linktorRecusouListarUsuarios(e) ? 'recusado'
                    : linktorRecusouCredenciais(e) ? 'credenciais' : mensagemDoErro(e))
            })
    }, [])

    // Sem a conversa carregada (não existe, ou o Linktor fora do ar) não há status: antes caía em "aberta", com
    // resposta e Resolver habilitados para uma conversa que não existe (RCHFLW-249).
    const status = useMemo(() => conv ? conv.status : null, [conv])
    const carregada = conv !== null
    const conexaoDoCanal = conv?.canalId ? conexoes[conv.canalId] ?? null : null
    const canalFora = conexaoDoCanal !== null && conexaoDoCanal !== 'connected'
    const escolhido = operadores?.find(o => o.id === assignee) ?? null

    const send = async (texto = draft.trim(), limparRascunho = true) => {
        if (!texto || busy || !carregada) return
        setBusy(true)
        try {
            await linktorInboxApi.sendMessage(id, texto)
            if (limparRascunho) setDraft('')
            await load()
        } catch (e) {
            notifications.show({ color: 'red', title: t('linktor.conversation.sendFailed'),
                message: mensagemDoErro(e) })
        } finally { setBusy(false) }
    }

    const assign = async () => {
        if (!assignee.trim()) return
        setBusy(true)
        try {
            await linktorInboxApi.assign(id, assignee.trim())
            notifications.show({ color: 'green', title: t('linktor.conversation.assigned'),
                message: t('linktor.conversation.assignedMsg', { assignee: escolhido?.nome || assignee.trim() }) })
            await load()
        } catch (e) {
            notifications.show({ color: 'red', title: t('linktor.conversation.assignFailed'),
                message: mensagemDoErro(e) })
        } finally { setBusy(false) }
    }

    const resolve = () => {
        confirmAction({
            title: t('confirmations.resolveConversationTitle'),
            message: t('confirmations.resolveConversationMessage'),
            confirmLabel: t('confirmations.resolve'),
            danger: false,
            onConfirm: async () => {
                setBusy(true)
                try {
                    await linktorInboxApi.resolve(id)
                    notifications.show({ color: 'green', title: t('linktor.conversation.resolved'),
                        message: t('linktor.conversation.resolvedMsg') })
                    await load()
                } catch (e) {
                    notifications.show({ color: 'red', title: t('linktor.conversation.resolveFailed'),
                        message: mensagemDoErro(e) })
                } finally { setBusy(false) }
            },
        })
    }

    // `closed` também encerra: é o que a lista do Inbox conta como encerrada.
    const resolved = status !== null && conversaEncerrada(status)
    const channel = conv?.canalNome ?? conv?.canalTipo ?? ''
    const canal = canalDoLinktor(conv?.canalTipo)
    const CanalIcon = canal.icon

    return (
        <Stack gap="lg" p="md" data-testid="linktor-conversation">
            <PageHeader
                icon={IconMessages}
                accent="teal"
                title={t('linktor.conversation.title')}
                subtitle={t('linktor.conversation.subtitle')}
                breadcrumbs={[
                    { label: t('linktor.inbox.title'), to: '/admin/linktor/inbox' },
                    { label: id.slice(0, 12) },
                ]}
                actions={
                    <>
                        {status !== null && (
                            <Badge size="lg" radius="sm" variant="dot" color={statusColor(status)}
                                   data-testid="lk-status">
                                {t(`linktor.status.${status}`, { defaultValue: status })}
                            </Badge>
                        )}
                        <Button component={Link} to="/admin/linktor/inbox" variant="default"
                                leftSection={<IconArrowLeft size={16} />}>
                            {t('linktor.conversation.back')}
                        </Button>
                    </>
                }
            />

            {error != null && (linktorDesligado(error) ? (
                // Integração desligada: o mesmo aviso traduzido do Inbox, não a frase do backend em inglês
                // (RCHFLW-188) — quem chega por um link velho fica sabendo por quê e onde ligar.
                <Alert color="blue" variant="light" icon={<IconPlugConnectedX size={18} />}
                       title={t('linktor.inbox.disabledTitle')} data-testid="linktor-conversation-disabled">
                    <Group justify="space-between" wrap="wrap" gap="sm">
                        <Text size="sm">{t('linktor.inbox.disabledBody')}</Text>
                        <Button size="xs" variant="light" onClick={() => navigate('/admin/linktor')}>
                            {t('linktor.inbox.openConfig')}
                        </Button>
                    </Group>
                </Alert>
            ) : <Alert color="red" variant="light" title={t('linktor.config.title')}
                       data-testid="lk-conversation-error">{mensagemDoErroDoLinktor(error)}</Alert>)}

            <Group align="flex-start" gap="lg" wrap="wrap">
                {/* Transcript + composer */}
                <Paper withBorder style={{ flex: '2 1 520px', minWidth: 0, overflow: 'hidden' }}>
                    <Group justify="space-between" px="md" py="xs" wrap="nowrap"
                           style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>
                        <Group gap={8} wrap="nowrap">
                            <ThemeIcon size={26} radius="md" variant="light" color={canal.color} aria-hidden>
                                <CanalIcon size={15} />
                            </ThemeIcon>
                            <Text size="sm" fw={600}>{channel || t('linktor.conversation.transcript')}</Text>
                        </Group>
                        <Text size="xs" c="dimmed">
                            {t('linktor.conversation.messageCount', { count: messages.length })}
                        </Text>
                    </Group>

                    <Box px="md" py="sm" mih={320} style={{ background: 'var(--bg3)' }}>
                        {loading ? (
                            <Stack gap="md" py="sm">
                                <Skeleton height={44} width="55%" radius="lg" />
                                <Skeleton height={44} width="45%" radius="lg" ml="auto" />
                                <Skeleton height={44} width="60%" radius="lg" />
                            </Stack>
                        ) : messages.length === 0 ? (
                            <EmptyState compact icon={<IconMessages />} accent="teal"
                                        title={t('linktor.conversation.noMessages')}
                                        description={t('linktor.conversation.noMessagesHint')} />
                        ) : (
                            <Stack gap="md" py="sm" role="log" aria-label={t('linktor.conversation.transcript')}>
                                {messages.map((m, i) => {
                                    const author = t(`linktor.conversation.sender.${m.remetente}`)
                                    const content = m.conteudo
                                    const at = m.criadaEm
                                    // Do lado de cá: o operador (sender_type user) e o bot do Linktor.
                                    const mine = m.remetente === 'operador' || m.remetente === 'fluxo' || m.remetente === 'bot'
                                    return (
                                        <Group key={m.id || i} gap="sm" align="flex-start" wrap="nowrap"
                                               data-testid="lk-message" data-sender={m.remetente}
                                               style={{ flexDirection: mine ? 'row-reverse' : 'row' }}>
                                            <ThemeIcon size={30} radius="xl" aria-hidden
                                                       variant={mine ? 'gradient' : 'light'}
                                                       color={mine ? undefined : 'gray'}
                                                       gradient={{ from: 'teal.4', to: 'cyan.7', deg: 135 }}>
                                                {m.remetente === 'fluxo' || m.remetente === 'bot' ? <IconRobot size={16} />
                                                    : mine ? <IconHeadset size={16} /> : <IconUser size={16} />}
                                            </ThemeIcon>
                                            <Stack gap={4} maw="75%" align={mine ? 'flex-end' : 'flex-start'}
                                                   style={{ minWidth: 0 }}>
                                                <Group gap={6} wrap="nowrap">
                                                    <Text size="xs" fw={600}>{author}</Text>
                                                    {at && <Text size="xs" c="dimmed">{formatInstant(at, locale)}</Text>}
                                                </Group>
                                                <Box px="md" py="xs" style={mine ? {
                                                    background: 'var(--mantine-color-teal-filled)',
                                                    color: 'var(--mantine-color-white)',
                                                    borderRadius: '16px 16px 4px 16px',
                                                } : {
                                                    background: 'var(--mantine-color-body)',
                                                    border: '1px solid var(--mantine-color-default-border)',
                                                    borderRadius: '16px 16px 16px 4px',
                                                }}>
                                                    {content && (
                                                        <Text size="sm" lh={1.6} style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                                                            {content}
                                                        </Text>
                                                    )}
                                                    {/* Foto, áudio, documento… (RCHFLW-249): virava um balão vazio. */}
                                                    <AnexosDaMensagem m={m} />
                                                </Box>
                                                {/* O que o operador e o bot mandaram: chegou ao cliente? (RCHFLW-224) */}
                                                {mine && m.entrega && <EntregaDaMensagemLinha entrega={m.entrega} />}
                                                {mine && pendenteHaMuito(m, agora) && (
                                                    <Group gap={6} wrap="nowrap" data-testid="lk-message-stuck">
                                                        <Text size="xs" c="orange">
                                                            {t('linktor.conversation.stuckPending')}
                                                        </Text>
                                                        {m.conteudo && !resolved && isAdmin && (
                                                            <Button size="compact-xs" variant="subtle" color="orange"
                                                                    disabled={busy} data-testid="lk-message-resend"
                                                                    onClick={() => void send(m.conteudo, false)}>
                                                                {t('linktor.conversation.resend')}
                                                            </Button>
                                                        )}
                                                    </Group>
                                                )}
                                            </Stack>
                                        </Group>
                                    )
                                })}
                            </Stack>
                        )}
                    </Box>

                    <Stack gap="xs" p="md" style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}>
                        {canalFora && (
                            <Alert color="orange" variant="light" icon={<IconPlugConnectedX size={16} />}
                                   data-testid="lk-channel-down">
                                {t('linktor.conversation.channelDown', { status: conexaoDoCanal })}
                            </Alert>
                        )}
                        <Textarea
                            size="sm"
                            label={t('linktor.conversation.reply')}
                            onKeyDown={e => {
                                // Ctrl/Cmd+Enter envia (RCHFLW-249); Enter sozinho continua quebrando a linha.
                                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.repeat) {
                                    e.preventDefault()
                                    if (isAdmin) void send()
                                }
                            }}
                            placeholder={status === 'closed' ? t('linktor.conversation.replyClosed')
                                : resolved ? t('linktor.conversation.replyResolved')
                                : t('linktor.conversation.replyPlaceholder')}
                            value={draft}
                            onChange={e => setDraft(e.currentTarget.value)}
                            autosize minRows={2}
                            disabled={busy || resolved || !carregada}
                            data-testid="lk-reply-input"
                        />
                        <Group justify="flex-end">
                            <PermissionTooltip missing={missing}>
                                <Button onClick={() => void send()} color="teal" leftSection={<IconSend size={15} />}
                                        disabled={busy || !draft.trim() || resolved || !isAdmin || !carregada}
                                        data-testid="lk-reply-send">{t('chat.send')}</Button>
                            </PermissionTooltip>
                        </Group>
                    </Stack>
                </Paper>

                {/* Side panel */}
                <Stack gap="lg" style={{ flex: '1 1 300px', minWidth: 280 }}>
                    <SectionCard icon={IconUserShare} accent="amber"
                                 title={t('linktor.conversation.handoff')}
                                 description={t('linktor.conversation.handoffHint')}>
                        <Stack gap="sm">
                            {operadores && operadores.length > 0 ? (
                                <NativeSelect
                                    size="sm"
                                    label={t('linktor.conversation.assignee')}
                                    value={assignee}
                                    onChange={e => setAssignee(e.currentTarget.value)}
                                    data={[
                                        { value: '', label: t('linktor.conversation.assigneeChoose') },
                                        // Inativo ou suspenso fica visível (pode ser o atual responsável),
                                        // com o status no rótulo, mas não pode ser escolhido.
                                        ...operadores.map(o => {
                                            const nome = o.email ? `${o.nome} · ${o.email}` : o.nome
                                            return operadorAtivo(o)
                                                ? { value: o.id, label: nome }
                                                : { value: o.id, disabled: true, label: `${nome} (${t(
                                                    `linktor.conversation.userStatus.${o.status}`,
                                                    { defaultValue: o.status })})` }
                                        }),
                                    ]}
                                    data-testid="lk-assignee"
                                />
                            ) : (
                                <>
                                    {operadoresFalha === 'recusado' ? (
                                        <Alert color="yellow" variant="light" data-testid="lk-users-forbidden">
                                            {t('linktor.conversation.usersForbidden')}
                                        </Alert>
                                    ) : operadoresFalha === 'credenciais' ? (
                                        <Alert color="red" variant="light" data-testid="lk-users-unauthorized">
                                            {t('linktor.conversation.usersUnauthorized')}
                                        </Alert>
                                    ) : operadoresFalha ? (
                                        <Alert color="red" variant="light" data-testid="lk-users-failed">
                                            {t('linktor.conversation.usersFailed', { error: operadoresFalha })}
                                        </Alert>
                                    ) : operadores ? (
                                        <Text size="sm" c="dimmed" data-testid="lk-users-empty">
                                            {t('linktor.conversation.usersEmpty')}
                                        </Text>
                                    ) : null}
                                    <TextInput
                                        size="sm"
                                        label={t('linktor.conversation.assignee')}
                                        placeholder={t('linktor.conversation.assigneePlaceholder')}
                                        value={assignee}
                                        onChange={e => setAssignee(e.currentTarget.value)}
                                        data-testid="lk-assignee"
                                    />
                                </>
                            )}
                            <Group justify="flex-end" gap="sm">
                                <PermissionTooltip missing={missing}>
                                    <Button color="green" variant="light" onClick={resolve}
                                            leftSection={<IconCircleCheck size={15} />}
                                            disabled={busy || resolved || !isAdmin || !carregada} data-testid="lk-resolve">
                                        {t('linktor.conversation.markResolved')}
                                    </Button>
                                </PermissionTooltip>
                                <PermissionTooltip missing={missing}>
                                    <Button onClick={assign} disabled={busy || !assignee.trim() || !isAdmin}
                                            data-testid="lk-assign" leftSection={<IconUserShare size={15} />}>
                                        {t('linktor.conversation.assign')}
                                    </Button>
                                </PermissionTooltip>
                            </Group>
                        </Stack>
                    </SectionCard>

                    <SectionCard icon={IconInfoCircle} accent="teal" title={t('linktor.conversation.details')}>
                        <SimpleGrid cols={2} spacing="md">
                            <Meta label={t('linktor.inbox.columns.status')}
                                  value={status === null ? '—' : t(`linktor.status.${status}`, { defaultValue: status })} />
                            <Meta label={t('linktor.inbox.columns.contact')} value={conv?.contato ?? '—'} />
                            <Meta label={t('linktor.inbox.columns.channel')} value={channel || '—'} />
                            <Meta label={t('linktor.inbox.columns.updated')}
                                  value={formatInstant(conv?.atualizadaEm, locale)} />
                            <Meta label={t('linktor.inbox.columns.id')} value={id.slice(0, 12)} />
                        </SimpleGrid>
                    </SectionCard>
                </Stack>
            </Group>
        </Stack>
    )
}

/** Status do Linktor: open, pending, resolved, closed. */
const statusColor = (s: string) => (conversaEncerrada(s) ? 'green' : s === 'pending' ? 'blue' : 'yellow')

/** Como cada status do Linktor aparece: ícone, cor e a frase. Lida em azul, como os dois tiques de quem usa o WhatsApp. */
const ENTREGA_VISUAL = {
    pending:   { Icone: IconClock,         cor: 'dimmed' },
    sent:      { Icone: IconCheck,         cor: 'dimmed' },
    delivered: { Icone: IconChecks,        cor: 'dimmed' },
    read:      { Icone: IconChecks,        cor: 'blue' },
    failed:    { Icone: IconAlertTriangle, cor: 'red' },
} as const

function EntregaDaMensagemLinha({ entrega }: { entrega: keyof typeof ENTREGA_VISUAL }) {
    const { t } = useTranslation()
    const { Icone, cor } = ENTREGA_VISUAL[entrega]
    return (
        <Group gap={4} wrap="nowrap" data-testid="lk-message-delivery" data-status={entrega}>
            <Icone size={13} aria-hidden color={cor === 'dimmed' ? 'var(--mantine-color-dimmed)'
                : `var(--mantine-color-${cor}-filled)`} />
            <Text size="xs" c={cor}>{t(`linktor.conversation.delivery.${entrega}`)}</Text>
        </Group>
    )
}

/** Pendente há mais que isto sem o canal confirmar o envio: avisa e oferece reenviar (RCHFLW-249). */
const PENDENTE_DEMAIS_MS = 2 * 60_000

function pendenteHaMuito(m: MensagemDoInbox, agora: number): boolean {
    if (m.entrega !== 'pending' || !m.criadaEm) return false
    const criada = Date.parse(m.criadaEm)
    return !Number.isNaN(criada) && agora - criada > PENDENTE_DEMAIS_MS
}

/** Os anexos da mensagem; sem anexo e sem texto, ao menos o tipo do conteúdo ("[imagem]"), nunca um balão vazio. */
function AnexosDaMensagem({ m }: { m: MensagemDoInbox }) {
    const { t } = useTranslation()
    const rotulo = (tipo: string) => t(`linktor.conversation.media.${tipo}`, { defaultValue: t('linktor.conversation.media.file') })
    if (m.anexos.length === 0) {
        if (m.conteudo || m.tipoDeConteudo === 'text') return null
        return <Text size="sm" fs="italic" data-testid="lk-message-media">[{rotulo(m.tipoDeConteudo)}]</Text>
    }
    return (
        <Stack gap={2}>
            {m.anexos.map((a, i) => {
                const tipo = a.tipo || m.tipoDeConteudo
                const texto = `[${rotulo(tipo)}${a.nome ? `: ${a.nome}` : ''}]`
                return a.url
                    ? <Anchor key={i} href={a.url} target="_blank" rel="noreferrer" size="sm" c="inherit" underline="always"
                              data-testid="lk-message-media">{texto}</Anchor>
                    : <Text key={i} size="sm" fs="italic" data-testid="lk-message-media">{texto}</Text>
            })}
        </Stack>
    )
}
