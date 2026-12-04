import i18n from 'i18next'
import { api, ApiError } from './api'
import { mensagemDoErro } from '../lib/errorMessage'

/**
 * Formas cruas do Linktor, como o backend as repassa (sem o envelope `{success, data}`). O Linktor
 * responde em snake_case (`updated_at`, `unread_count`, `sender_type`…, tags JSON das entidades em
 * `internal/domain/entity`); as telas não leem essas formas — leem as de baixo, traduzidas aqui.
 *
 * <p>Este arquivo é o ponto único de tradução (RCHFLW-112): as páginas liam `channelType`,
 * `updatedAt`, `lastMessagePreview` e `direction`, campos que o Linktor nunca mandou, e mostravam "—"
 * em todas as colunas e "user" como autor de toda mensagem.</p>
 */
export type LinktorConversation = Record<string, unknown>
export type LinktorMessage      = Record<string, unknown>
export type LinktorContact      = Record<string, unknown>
export type LinktorChannel      = Record<string, unknown>
export type LinktorUser         = Record<string, unknown>

/** Uma linha do Inbox. Campo que o Linktor não mandou fica `null` — a tela mostra "—", não inventa. */
export type ConversaDoInbox = {
    id: string
    /** `open`, `pending`, `resolved` ou `closed` (`ConversationStatus` do Linktor). */
    status: string
    /** `assigned_user_id`: o Linktor não tem status "atribuída", tem o usuário atribuído. */
    atribuidaA: string | null
    contato: string | null
    /** `last_message.content`: o Linktor manda a mais recente na listagem; no detalhe não manda. */
    ultimaMensagem: string | null
    canalId: string | null
    canalTipo: string | null
    canalNome: string | null
    atualizadaEm: string | null
    naoLidas: number
}

/** Quem escreveu, pelo `sender_type` do Linktor (`contact`, `user`, `bot`, `system`). */
export type RemetenteDoLinktor = 'contato' | 'operador' | 'fluxo' | 'bot' | 'sistema' | 'desconhecido'

/** Um anexo da mensagem (`attachments` do Linktor): a foto que o cliente mandou, um documento… */
export type AnexoDaMensagem = { tipo: string; nome: string | null; url: string | null }

export type MensagemDoInbox = {
    id: string
    remetente: RemetenteDoLinktor
    conteudo: string
    criadaEm: string | null
    /**
     * O `status` da mensagem no Linktor (`MessageStatus`): pending → sent → delivered → read, ou failed. O canal
     * (ex.: o WhatsApp pelo bridge) é quem confirma entregue/lida. Valor fora dessa lista fica `null`.
     */
    entrega: EntregaDaMensagem | null
    /** `content_type` do Linktor (text, image, audio, video, document, location…). */
    tipoDeConteudo: string
    anexos: AnexoDaMensagem[]
    /** O motivo da falha de entrega (`error_message`), quando o Linktor diz. */
    erro: string | null
}

export type EntregaDaMensagem = 'pending' | 'sent' | 'delivered' | 'read' | 'failed'
const ENTREGAS: ReadonlySet<string> = new Set<EntregaDaMensagem>(['pending', 'sent', 'delivered', 'read', 'failed'])

/** Um usuário do Linktor que pode receber a conversa (`GET /users`, `UserResponse`). */
export type OperadorDoLinktor = {
    id: string
    nome: string
    email: string
    papel: string
    status: string
}

export type CanalDoInbox = {
    id: string
    nome: string
    tipo: string
    /** `connection_status` (connected, disconnected…). */
    conexao: string | null
}

/**
 * A conversa terminou: `resolved` ou `closed`. O Linktor trata os dois igual (grava `resolved_at` para
 * ambos e reabre ambos quando o contato escreve de novo); as telas também, para que a lista e o detalhe
 * não discordem sobre a mesma conversa.
 */
export const conversaEncerrada = (status: string): boolean => status === 'resolved' || status === 'closed'

/**
 * Pode receber a conversa: o Linktor atribui a qualquer usuário, sem olhar o status, e um usuário
 * `inactive` ou `suspended` nunca a veria.
 */
export const operadorAtivo = (o: OperadorDoLinktor): boolean => o.status === 'active'

const texto = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)
const objeto = (v: unknown): Record<string, unknown> =>
    (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})

export function conversaDoLinktor(raw: LinktorConversation): ConversaDoInbox {
    const contato = objeto(raw.contact)
    const canal = objeto(raw.channel)
    const ultima = objeto(raw.last_message)
    return {
        id: String(raw.id ?? ''),
        status: texto(raw.status) ?? 'open',
        atribuidaA: texto(raw.assigned_user_id),
        contato: texto(contato.name),
        ultimaMensagem: texto(ultima.content),
        canalId: texto(raw.channel_id) ?? texto(canal.id),
        canalTipo: texto(canal.type),
        canalNome: texto(canal.name),
        atualizadaEm: texto(raw.updated_at),
        naoLidas: typeof raw.unread_count === 'number' ? raw.unread_count : 0,
    }
}

const REMETENTES: Record<string, RemetenteDoLinktor> = {
    contact: 'contato', user: 'operador', bot: 'bot', system: 'sistema',
}

/**
 * A marca que o archflow põe na resposta escrita por um fluxo (`LinktorHttpClient.METADATA_ORIGEM`). O Linktor grava
 * operador e chave de API como `sender_type=user`; sem a marca, a resposta automática aparecia como "Operador"
 * (RCHFLW-249).
 */
const ORIGEM = 'archflow_origem'

export function mensagemDoLinktor(raw: LinktorMessage): MensagemDoInbox {
    const metadata = objeto(raw.metadata)
    const remetente = REMETENTES[String(raw.sender_type ?? '')] ?? 'desconhecido'
    const anexos = Array.isArray(raw.attachments) ? raw.attachments.map(a => {
        const anexo = objeto(a)
        return { tipo: String(anexo.type ?? ''), nome: texto(anexo.filename), url: texto(anexo.url) }
    }) : []
    return {
        id: String(raw.id ?? ''),
        remetente: remetente === 'operador' && metadata[ORIGEM] === 'fluxo' ? 'fluxo' : remetente,
        conteudo: typeof raw.content === 'string' ? raw.content : '',
        criadaEm: texto(raw.created_at),
        entrega: ENTREGAS.has(String(raw.status)) ? raw.status as EntregaDaMensagem : null,
        tipoDeConteudo: String(raw.content_type ?? 'text') || 'text',
        anexos,
        erro: texto(raw.error_message),
    }
}

/**
 * Da mais antiga para a mais nova, como se lê uma conversa. O Linktor pagina para trás e devolve a
 * mais nova primeiro (o cursor aponta para a última da página, a mais antiga). Ordena pelo instante do
 * `created_at`, e não pelo texto: o Go escreve a fração de segundo com tamanho variável ("…:00Z" vs
 * "…:00.5Z"), e a ordem das strings erra. No mesmo instante, ou com instante ilegível, vale a ordem
 * inversa da resposta.
 */
export function emOrdemCronologica(mensagens: MensagemDoInbox[]): MensagemDoInbox[] {
    return mensagens
        .map((m, i) => ({ m, i, t: m.criadaEm ? Date.parse(m.criadaEm) : NaN }))
        .sort((a, b) => {
            const porTempo = Number.isNaN(a.t) || Number.isNaN(b.t) ? 0 : a.t - b.t
            return porTempo !== 0 ? porTempo : b.i - a.i
        })
        .map(x => x.m)
}

export function operadorDoLinktor(raw: LinktorUser): OperadorDoLinktor {
    return {
        id: String(raw.id ?? ''),
        nome: String(raw.name ?? ''),
        email: String(raw.email ?? ''),
        papel: String(raw.role ?? ''),
        status: String(raw.status ?? ''),
    }
}

export function canalDoInbox(raw: LinktorChannel): CanalDoInbox {
    const id = String(raw.id ?? '')
    return {
        id,
        nome: texto(raw.name) ?? id,
        tipo: String(raw.type ?? ''),
        conexao: texto(raw.connection_status),
    }
}

/** O status que o Linktor respondeu, quando o backend o repassou num 502 (`linktorStatus`). */
function statusDoLinktor(e: unknown): unknown {
    return e instanceof ApiError && e.status === 502 ? e.details?.linktorStatus : undefined
}

/**
 * O Linktor recusou listar usuários: `GET /users` exige papel admin/owner (`RequireRole`, 403), e uma
 * chave de API tem o papel `api`. O backend devolve 502 com o status do Linktor em `linktorStatus` — não
 * 401/403, que a UI confundiria com a própria sessão.
 */
export function linktorRecusouListarUsuarios(e: unknown): boolean {
    return statusDoLinktor(e) === 403
}

/**
 * O Linktor não aceitou as credenciais (401 do middleware de autenticação): a chave é inválida ou
 * expirou. É outra causa, com outro remédio — dizer "falta papel admin" aqui mandaria o operador
 * mexer no papel de uma chave que nem autentica.
 */
export function linktorRecusouCredenciais(e: unknown): boolean {
    return statusDoLinktor(e) === 401
}

/**
 * A integração está desligada neste tenant: o backend responde 503 com a frase dele, em inglês ("Linktor
 * integration is disabled; ..."). Não é falha — as telas mostram o aviso traduzido com o atalho para a
 * configuração. Compartilhado pelo Inbox e pela conversa (RCHFLW-188: a conversa mostrava a frase crua).
 */
export function linktorDesligado(erro: unknown): boolean {
    // O backend manda o código da situação (QA8); a frase só vale para um backend sem ele.
    const codigo = codigoDoErro(erro)
    if (codigo) return codigo === 'LINKTOR_DISABLED'
    return /disabled/i.test(mensagemDoErro(erro))
}

/** O `code` da resposta de erro do proxy do Linktor (`LINKTOR_DISABLED`, `LINKTOR_NOT_CONFIGURED`, `LINKTOR_UNREACHABLE`,
 * `LINKTOR_BAD_CREDENTIAL`). */
function codigoDoErro(erro: unknown): string | undefined {
    const codigo = erro instanceof ApiError ? erro.details?.code : undefined
    return typeof codigo === 'string' ? codigo : undefined
}

/**
 * A falha do Linktor numa frase traduzida (QA8): o backend responde com a frase dele, em inglês ("Linktor
 * /conversations?limit=25&offset=0 returned HTTP 401 — ...", "Linktor apiBaseUrl is not configured"), e as telas
 * a mostravam crua. Pelo código e pelo status do Linktor; o que não for reconhecido cai na frase do servidor.
 */
export function mensagemDoErroDoLinktor(erro: unknown): string {
    const codigo = codigoDoErro(erro)
    if (codigo === 'LINKTOR_NOT_CONFIGURED') return i18n.t('linktor.inbox.errors.notConfigured')
    if (codigo === 'LINKTOR_UNREACHABLE') return i18n.t('linktor.inbox.errors.unreachable')
    // Chave/token com caractere que não cabe num cabeçalho HTTP: a frase do cliente HTTP repetia o segredo (QA10).
    if (codigo === 'LINKTOR_BAD_CREDENTIAL') return i18n.t('linktor.inbox.errors.badCredential')
    const status = statusDoLinktor(erro)
    if (status === 401) return i18n.t('linktor.inbox.errors.unauthorized')
    if (status === 403) return i18n.t('linktor.inbox.errors.forbidden')
    if (status === 404) return i18n.t('linktor.inbox.errors.notFound')
    if (typeof status === 'number') return i18n.t('linktor.inbox.errors.httpStatus', { status })
    return mensagemDoErro(erro)
}

export const linktorInboxApi = {
    listConversations: async (limit = 25, offset = 0) =>
        (await api.get<LinktorConversation[]>(`/admin/linktor/inbox/conversations?limit=${limit}&offset=${offset}`))
            .map(conversaDoLinktor),
    getConversation: async (id: string) =>
        conversaDoLinktor(await api.get<LinktorConversation>(
            `/admin/linktor/inbox/conversations/${encodeURIComponent(id)}`)),
    listMessages: async (id: string, limit = 50) =>
        emOrdemCronologica((await api.get<LinktorMessage[]>(
            `/admin/linktor/inbox/conversations/${encodeURIComponent(id)}/messages?limit=${limit}`))
            .map(mensagemDoLinktor)),
    sendMessage: (id: string, content: string) =>
        api.post<LinktorMessage>(
            `/admin/linktor/inbox/conversations/${encodeURIComponent(id)}/messages`,
            { content }),
    assign: (id: string, userId: string) =>
        api.post<LinktorConversation>(
            `/admin/linktor/inbox/conversations/${encodeURIComponent(id)}/assign`,
            { userId }),
    resolve: (id: string) =>
        api.post<LinktorConversation>(
            `/admin/linktor/inbox/conversations/${encodeURIComponent(id)}/resolve`),
    listContacts: (limit = 25, offset = 0) =>
        api.get<LinktorContact[]>(`/admin/linktor/inbox/contacts?limit=${limit}&offset=${offset}`),
    listChannels: async () =>
        (await api.get<LinktorChannel[]>(`/admin/linktor/inbox/channels`)).map(canalDoInbox),
    listUsers: async () =>
        (await api.get<LinktorUser[]>(`/admin/linktor/inbox/users`)).map(operadorDoLinktor),
}
