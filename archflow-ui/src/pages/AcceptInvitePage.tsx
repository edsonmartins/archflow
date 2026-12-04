import { PasswordInput, Button, Stack, Text, Alert, Title, Anchor } from '@mantine/core'
import { IconAlertCircle, IconCircleCheck, IconArrowRight } from '@tabler/icons-react'
import { useEffect, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { acceptInvitation, invitationStatus } from '../services/admin-api'
import { MIN_INVITE_PASSWORD, mensagemDeUsuarioDoWorkspace } from '../lib/workspaceUserError'
import { SERVER_DEFAULT_TENANT } from '../lib/actingTenant'
import LanguageSwitcher from '../components/layout/LanguageSwitcher'
import brandMark from '../assets/brand/mark.png'

/** O mesmo mínimo que o backend confere (`WorkspaceUserService.MIN_PASSWORD_LENGTH`). */
const MIN_PASSWORD = MIN_INVITE_PASSWORD

/**
 * Aceite de convite (RCHFLW-85): o convidado abre o link que o administrador repassou, define a senha e
 * passa a entrar pelo login. O produto não envia e-mail — o link aparece uma vez para quem convidou.
 *
 * <p>A página não tenta adivinhar nada do token: o backend diz se ele é inválido, já usado ou vencido, e
 * o código da recusa vira a frase no idioma da página (`lib/workspaceUserError`).</p>
 */
export default function AcceptInvitePage() {
    const { t } = useTranslation()
    const [params] = useSearchParams()
    const token = params.get('token') ?? ''
    const [password, setPassword] = useState('')
    const [confirm, setConfirm] = useState('')
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [username, setUsername] = useState<string | null>(null)

    // O link é conferido ao abrir (RCHFLW-241): já usado ou vencido, a página diz logo, em vez de mostrar o
    // formulário e só recusar no envio. Falha na consulta (rede): segue com o formulário, e o envio decide.
    const [linkStatus, setLinkStatus] = useState<'VALID' | 'INVALID' | 'EXPIRED' | null>(null)
    // Para quem é o convite (QA8 RCHFLW-251): e-mail mascarado e workspace, só com o link válido.
    const [destino, setDestino] = useState<{ email?: string; workspace?: string; workspaceName?: string }>({})
    useEffect(() => {
        if (!token) return
        let cancelled = false
        invitationStatus(token)
            .then(({ status, email, workspace, workspaceName }) => {
                if (cancelled) return
                setLinkStatus(status)
                setDestino({ email, workspace, workspaceName })
            })
            .catch(() => { if (!cancelled) setLinkStatus('VALID') })
        return () => { cancelled = true }
    }, [token])

    // O nome do workspace, não o id (RCHFLW-298: "no workspace qa8-cliente", "no workspace __default__"): o nome
    // cadastrado quando o servidor o manda; o tenant padrão, que não tem cadastro, com um rótulo legível.
    const nomeDoWorkspace = destino.workspaceName
        ?? (destino.workspace === SERVER_DEFAULT_TENANT ? t('acceptInvite.defaultWorkspace') : destino.workspace)

    const mismatch = confirm.length > 0 && password !== confirm
    // A mesma regra do servidor: pelo menos MIN caracteres e não só espaços (8 espaços eram aceitos pela tela e
    // recusados pelo servidor, RCHFLW-241).
    const blank = password.length > 0 && password.trim() === ''
    const tooShort = password.length > 0 && (password.length < MIN_PASSWORD || blank)
    const passwordOk = password.length >= MIN_PASSWORD && !blank

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault()
        if (!token || mismatch || !passwordOk) return
        setSaving(true)
        setError(null)
        try {
            const accepted = await acceptInvitation(token, password)
            setUsername(accepted.username)
        } catch (err) {
            setError(mensagemDeUsuarioDoWorkspace(err, t, t('acceptInvite.failed')))
        } finally {
            setSaving(false)
        }
    }

    return (
        <div className="af-login af-login--single" data-testid="accept-invite-page">
            <main className="af-login-panel" style={{ flex: 1 }}>
                <div className="af-login-lang"><LanguageSwitcher /></div>
                <div className="af-login-form" data-testid="accept-invite">
                    <img src={brandMark} alt="" aria-hidden className="af-login-mark" />
                    <Title order={2} className="af-login-welcome" mb={10}>{t('acceptInvite.title')}</Title>

                    {username ? (
                        <Stack gap="md">
                            <Alert color="teal" variant="light" icon={<IconCircleCheck size={16} />}
                                   data-testid="accept-invite-done">
                                {t('acceptInvite.done', { username })}
                            </Alert>
                            <Button component={Link} to="/login" rightSection={<IconArrowRight size={16} />}>
                                {t('acceptInvite.goToLogin')}
                            </Button>
                        </Stack>
                    ) : token && (linkStatus === 'INVALID' || linkStatus === 'EXPIRED') ? (
                        <Stack gap="md">
                            <Alert color="red" variant="light" icon={<IconAlertCircle size={16} />}
                                   data-testid="accept-invite-error">
                                {t(linkStatus === 'EXPIRED' ? 'workspaceUserErrors.INVITATION_EXPIRED'
                                    : 'acceptInvite.linkUsed')}
                            </Alert>
                            <Anchor component={Link} to="/login" size="sm" data-testid="accept-invite-login">
                                {t('acceptInvite.backToLogin')}
                            </Anchor>
                        </Stack>
                    ) : !token ? (
                        // Sem token não há o que fazer aqui: o caminho de volta ao login, que faltava.
                        <Stack gap="md">
                            <Alert color="red" variant="light" icon={<IconAlertCircle size={16} />}
                                   data-testid="accept-invite-error">
                                {t('acceptInvite.missingToken')}
                            </Alert>
                            <Anchor component={Link} to="/login" size="sm" data-testid="accept-invite-login">
                                {t('acceptInvite.backToLogin')}
                            </Anchor>
                        </Stack>
                    ) : (
                        <form onSubmit={handleSubmit}>
                            <Stack gap="md">
                                {destino.email && (
                                    <Text size="sm" fw={500} data-testid="accept-invite-target">
                                        {nomeDoWorkspace
                                            ? t('acceptInvite.targetWithWorkspace', { email: destino.email, workspace: nomeDoWorkspace })
                                            : t('acceptInvite.target', { email: destino.email })}
                                    </Text>
                                )}
                                <Text c="dimmed" size="sm" lh={1.6}>
                                    {t('acceptInvite.subtitle', { min: MIN_PASSWORD })}
                                </Text>
                                {error && (
                                    <Alert color="red" variant="light" icon={<IconAlertCircle size={16} />}
                                           data-testid="accept-invite-error">
                                        {error}
                                    </Alert>
                                )}
                                <PasswordInput label={t('acceptInvite.password')} value={password} required
                                               autoComplete="new-password"
                                               error={blank ? t('acceptInvite.blank')
                                                   : tooShort ? t('acceptInvite.tooShort', { min: MIN_PASSWORD }) : undefined}
                                               onChange={(e) => setPassword(e.currentTarget.value)} />
                                <PasswordInput label={t('acceptInvite.confirm')} value={confirm} required
                                               autoComplete="new-password"
                                               error={mismatch ? t('acceptInvite.mismatch') : undefined}
                                               onChange={(e) => setConfirm(e.currentTarget.value)} />
                                <Button type="submit" loading={saving}
                                        disabled={!passwordOk || password !== confirm}>
                                    {t('acceptInvite.submit')}
                                </Button>
                                <Anchor component={Link} to="/login" size="sm">{t('acceptInvite.haveAccount')}</Anchor>
                            </Stack>
                        </form>
                    )}
                </div>
            </main>
        </div>
    )
}
