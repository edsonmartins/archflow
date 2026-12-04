import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    Alert,
    Badge,
    Button,
    Grid,
    Select,
    Stack,
    Text,
} from '@mantine/core';
import {
    IconAlertCircle, IconMessages, IconMicrophone, IconRefresh, IconUserCircle,
} from '@tabler/icons-react';
import { PageHeader } from '../components/PageHeader';
import { SectionCard } from '../components/SectionCard';
import MicButton from '../components/voice/MicButton';
import Transcript, { type TranscriptTurn } from '../components/voice/Transcript';
import {
    RealtimeClient,
    realtimeTenantId,
    type RealtimeMessage,
    type RealtimeStatus,
} from '../services/realtime-client';
import { workflowConfigApi } from '../services/workflow-config-api';
import { usePermissions } from '../lib/permissions';
import { PermissionTooltip } from '../components/PermissionTooltip';

/**
 * Static fallback personas used while the backend call resolves or in
 * offline dev. Kept small and local to avoid a blank dropdown when
 * {@code /workflow/personas} is unreachable.
 */
const FALLBACK_PERSONAS = [
    { value: 'order_tracking', icon: '🚚' },
    { value: 'complaint',      icon: '🛡️' },
    { value: 'sales',          icon: '💼' },
    { value: 'general',        icon: '🤖' },
];

/**
 * Os erros do RealtimeClient e do navegador chegavam em inglês ao alerta ("Microphone permission denied",
 * "WebSocket error") — QA8. Os conhecidos ganham texto traduzido; o resto (mensagem do servidor) passa como veio.
 */
export function voiceErrorText(raw: unknown, t: (key: string) => string): string {
    if (raw instanceof Error && (raw.name === 'NotAllowedError' || raw.name === 'SecurityError')) {
        return t('voicePlayground.errors.micDenied');
    }
    if (raw instanceof Error && (raw.name === 'NotFoundError' || raw.name === 'OverconstrainedError')) {
        return t('voicePlayground.errors.micNotFound');
    }
    const message = raw instanceof Error ? raw.message : typeof raw === 'string' ? raw : '';
    switch (message) {
        case 'Microphone permission denied': return t('voicePlayground.errors.micDenied');
        case 'WebSocket connect timeout': return t('voicePlayground.errors.connectTimeout');
        case 'WebSocket error': return t('voicePlayground.errors.connectFailed');
        case '': return t('voicePlayground.startFailed');
        default: return message;
    }
}

/**
 * Voice / Realtime playground.
 *
 * Inspired by PraisonAI's `realtimeclient` example: pick a persona,
 * tap the mic, talk to the agent and watch the transcript update live.
 * The actual realtime adapter is plug-and-play — backend can wire
 * OpenAI Realtime, Gemini Live or any equivalent provider behind the
 * `/realtime/{tenantId}/{personaId}` WebSocket endpoint.
 */
export default function VoicePlaygroundPage() {
    const { t } = useTranslation();
    // A sessão de voz põe o agente da persona para responder: o handshake do WebSocket exige
    // workflow:execute, como o POST /ag-ui/agent (QA2 RCHFLW-158).
    const canRun = usePermissions()('workflow:execute');
    // null = a lista do servidor ainda não veio (ou falhou): vale a de reserva, com os nomes no idioma da interface.
    const [serverPersonas, setPersonas] = useState<{ value: string; label: string }[] | null>(null);
    // As do servidor vêm com o rótulo em inglês ("Order Tracking"): traduzidas pelo id, como os modelos da galeria;
    // uma persona sem tradução (de um plugin, por exemplo) segue com o rótulo como veio (RCHFLW-287).
    const personas = serverPersonas?.map(p => ({
        value: p.value, label: t(`voicePlayground.personas.${p.value}`, { defaultValue: p.label }),
    })) ?? FALLBACK_PERSONAS.map(p => ({
        value: p.value, label: `${p.icon} ${t(`voicePlayground.fallbackPersonas.${p.value}`)}`,
    }));
    const [persona, setPersona]   = useState<string>(FALLBACK_PERSONAS[0].value);
    const [status, setStatus]     = useState<RealtimeStatus>('idle');
    const [turns, setTurns]       = useState<TranscriptTurn[]>([]);
    const [error, setError]       = useState<string | null>(null);
    const clientRef = useRef<RealtimeClient | null>(null);

    // Pull the real persona list from the backend so this page doesn't
    // drift from `/workflow/personas`. Falls back silently on failure.
    useEffect(() => {
        let cancelled = false;
        workflowConfigApi.getPersonas()
            .then(list => {
                if (cancelled || list.length === 0) return;
                const mapped = list.map(p => ({ value: p.id, label: p.label }));
                setPersonas(mapped);
                // Preserve current selection if still valid; else switch to first.
                setPersona(prev => mapped.some(p => p.value === prev) ? prev : mapped[0].value);
            })
            .catch(() => { /* keep fallback */ });
        return () => { cancelled = true };
    }, []);

    /**
     * Stores the last {@code offStatus + offMessage} combo registered
     * against {@code clientRef}. Kept as a {@link useRef} so we never
     * need to attach the unsubscribe functions to the client instance
     * itself (which required unsafe casts to add an {@code __off}
     * property). Cleanup always goes through {@link disposeListeners}.
     */
    const listenerOffRef = useRef<(() => void) | null>(null);

    const disposeListeners = useCallback(() => {
        const off = listenerOffRef.current;
        if (off) {
            try { off(); } catch { /* ignore — listeners are best-effort */ }
            listenerOffRef.current = null;
        }
    }, []);

    const ensureClient = useCallback(() => {
        if (clientRef.current) return clientRef.current;
        const tenantId = realtimeTenantId(
            sessionStorage.getItem('archflow_impersonate_tenant'),
            sessionStorage.getItem('archflow_token'),
        );
        const client = new RealtimeClient({ tenantId, personaId: persona });

        const offStatus = client.onStatus(setStatus);
        const offMessage = client.onMessage((m: RealtimeMessage) => {
            if (m.type === 'transcript') {
                setTurns((prev) => mergeTurn(prev, m.data));
            } else if (m.type === 'error') {
                setError(voiceErrorText(m.data.message, t));
            }
        });
        listenerOffRef.current = () => {
            offStatus();
            offMessage();
        };

        clientRef.current = client;
        return client;
    }, [persona, t]);

    const handleStart = async () => {
        setError(null);
        const client = ensureClient();
        try {
            await client.start();
        } catch (e) {
            setError(voiceErrorText(e, t));
        }
    };

    const handleStop = async () => {
        const client = clientRef.current;
        if (!client) return;
        await client.stop();
        // O cliente parado não é reaproveitado (RCHFLW-242): ele guarda a persona com que foi criado, e a próxima
        // sessão abria /realtime/{tenant}/{persona antiga} mesmo com outra escolhida no select. O transcrito fica.
        if (clientRef.current === client) {
            disposeListeners();
            clientRef.current = null;
        }
    };

    const handleReset = useCallback(() => {
        const client = clientRef.current;
        if (client) {
            client.stop().catch(() => {});
        }
        disposeListeners();
        clientRef.current = null;
        setTurns([]);
        setStatus('idle');
        setError(null);
    }, [disposeListeners]);

    // Reset client when persona changes mid-session
    useEffect(() => {
        if (status === 'idle' || status === 'closed') {
            // Sem sessão ativa: só descarta o cliente da persona anterior (se sobrou algum), sem apagar o transcrito.
            if (clientRef.current) {
                disposeListeners();
                clientRef.current = null;
            }
            return;
        }
        handleReset();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [persona]);

    // Cleanup on unmount
    useEffect(() => {
        return () => {
            const client = clientRef.current;
            if (client) {
                client.stop().catch(() => {});
            }
            disposeListeners();
        };
    }, [disposeListeners]);

    return (
        <Stack p="md" gap="lg">
            <PageHeader
                icon={IconMicrophone}
                accent="violet"
                title={t('voicePlayground.title')}
                subtitle={t('voicePlayground.subtitle')}
                actions={
                    <>
                        <Badge
                            size="lg"
                            variant="dot"
                            color={statusColor(status)}
                            data-testid="voice-status"
                        >
                            {t(`voicePlayground.status.${status}`, { defaultValue: status })}
                        </Badge>
                        <Button
                            variant="default"
                            leftSection={<IconRefresh size={16} />}
                            onClick={handleReset}
                            data-testid="voice-reset"
                        >
                            {t('voicePlayground.reset')}
                        </Button>
                    </>
                }
            />

            {error && (
                <Alert color="red" variant="light" icon={<IconAlertCircle size={16} />}>
                    {error}
                </Alert>
            )}

            <Grid gap="lg" align="stretch">
                <Grid.Col span={{ base: 12, md: 5, lg: 4 }}>
                    <SectionCard
                        h="100%"
                        icon={IconUserCircle}
                        accent="violet"
                        title={t('voicePlayground.sessionTitle')}
                        description={t('voicePlayground.sessionHint')}
                    >
                        <Stack gap="lg">
                            <Select
                                size="sm"
                                label={t('voicePlayground.persona')}
                                description={t('voicePlayground.personaHint')}
                                data={personas}
                                value={persona}
                                onChange={(v) => v && setPersona(v)}
                                data-testid="voice-persona"
                            />
                            <Stack align="center" gap="md" py="md">
                                <PermissionTooltip missing={canRun ? null : 'workflow:execute'}>
                                    <MicButton status={status} onStart={handleStart} onStop={handleStop}
                                               disabled={!canRun} />
                                </PermissionTooltip>
                            </Stack>
                            <Text size="xs" c="dimmed" ta="center" lh={1.55}>
                                {t('voicePlayground.micHint')}
                            </Text>
                        </Stack>
                    </SectionCard>
                </Grid.Col>
                <Grid.Col span={{ base: 12, md: 7, lg: 8 }}>
                    <SectionCard
                        h="100%"
                        icon={IconMessages}
                        accent="violet"
                        title={t('voicePlayground.transcript')}
                        description={t('voicePlayground.transcriptHint', { count: turns.length })}
                    >
                        <Transcript turns={turns} />
                    </SectionCard>
                </Grid.Col>
            </Grid>
        </Stack>
    );
}

function statusColor(status: RealtimeStatus): string {
    switch (status) {
        case 'idle':
        case 'closed':
            return 'gray';
        case 'requesting_mic':
        case 'connecting':
            return 'yellow';
        case 'recording':
            return 'red';
        case 'speaking':
            return 'teal';
        case 'error':
            return 'red';
    }
}

/**
 * Merge a new transcript fragment into the running turn list.
 *
 * Partial fragments (final=false) keep updating the same speaker bubble
 * until a final fragment of the same speaker arrives. Once final, the
 * next non-final fragment of the same speaker starts a brand new turn.
 */
function mergeTurn(
    prev: TranscriptTurn[],
    incoming: { speaker: 'user' | 'agent'; text: string; final: boolean },
): TranscriptTurn[] {
    if (prev.length === 0) {
        return [{ id: makeId(), speaker: incoming.speaker, text: incoming.text, final: incoming.final }];
    }
    const last = prev[prev.length - 1];
    if (last.speaker === incoming.speaker && !last.final) {
        const next = [...prev];
        next[next.length - 1] = {
            ...last,
            text: incoming.text,
            final: incoming.final,
        };
        return next;
    }
    return [
        ...prev,
        { id: makeId(), speaker: incoming.speaker, text: incoming.text, final: incoming.final },
    ];
}

function makeId(): string {
    return `t_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}
