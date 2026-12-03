import { create } from 'zustand';
import { authApi } from '../services/api';
import { TOKEN_REFRESHED_EVENT } from '../lib/sessionEvents';
import { useTenantStore, type UserRole } from './useTenantStore';
import { onSessionEnded } from './workflow-store';
import { clearLastRunInputs } from '../lib/runInput';

/**
 * Papéis do backend (ADMIN/DESIGNER/EXECUTOR/VIEWER, com ou sem ROLE_) → papel da UI. ADMIN é o superadmin (telas
 * de tenants e Configuração global) só quando o token é do tenant padrão; o ADMIN de um tenant cliente administra o
 * próprio workspace (RCHFLW-232 — o servidor recusa a ele as rotas da plataforma).
 */
export function mapRolesToUserRole(roles: string[], tokenTenant: string | null = null): UserRole {
    const normalized = roles.map((r) => r.replace(/^ROLE_/i, '').toLowerCase());
    if (normalized.includes('superadmin') || normalized.includes('super_admin')) return 'superadmin';
    if (normalized.includes('admin')) {
        return tokenTenant === null || tokenTenant === DEFAULT_TENANT_ID ? 'superadmin' : 'tenant_admin';
    }
    if (normalized.includes('tenant_admin')) return 'tenant_admin';
    if (normalized.includes('designer') || normalized.includes('executor') || normalized.includes('editor')) return 'editor';
    return 'viewer';
}

/** A claim `tenantId` do access token; null sem ela (tenant padrão) ou com token ilegível. */
function tenantDoToken(token: string): string | null {
    try {
        const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
        return typeof payload?.tenantId === 'string' && payload.tenantId.trim() ? payload.tenantId.trim() : null;
    } catch {
        return null;
    }
}

/** O tenant padrão do servidor (DefaultTenant.ID): token sem a claim também é dele. */
const DEFAULT_TENANT_ID = '__default__';

interface User {
    id: string;
    username: string;
    name: string;
    email: string;
    roles: string[];
}

interface AuthState {
    user: User | null;
    token: string | null;
    loading: boolean;
    error: string | null;
    /** O `code` da recusa do login (ex.: INVALID_CREDENTIALS), para a tela traduzir (RCHFLW-213). */
    errorCode: string | null;

    login: (username: string, password: string) => Promise<void>;
    logout: () => Promise<void>;
    loadUser: () => Promise<void>;
    clearError: () => void;
    isAuthenticated: () => boolean;
}

/**
 * Token renovado (services/api): relê o `/auth/me`, para o papel trocado por um admin valer no menu e nas rotas
 * de Administração sem F5 — o papel da UI só era lido no login e quando faltava o usuário (QA8, RCHFLW-251).
 * Registrado antes do store; o callback só roda depois, numa renovação.
 */
if (typeof window !== 'undefined') {
    window.addEventListener(TOKEN_REFRESHED_EVENT, () => {
        const token = sessionStorage.getItem('archflow_token');
        if (!token || !useAuthStore.getState().token) return;
        useAuthStore.setState({ token });
        void useAuthStore.getState().loadUser();
    });
}

export const useAuthStore = create<AuthState>((set, get) => ({
    user: null,
    token: sessionStorage.getItem('archflow_token'),
    loading: false,
    error: null,
    errorCode: null,

    login: async (username, password) => {
        set({ loading: true, error: null, errorCode: null });
        // Entrar com outra conta encerra a anterior, como o Sair (QA8, RCHFLW-251): a sessão no servidor, a
        // personificação, o papel e os fluxos em memória. Antes só os tokens eram trocados.
        if (sessionStorage.getItem('archflow_token')) {
            try {
                await authApi.logout();
            } catch {
                // sessão anterior já vencida: nada a encerrar no servidor
            }
        }
        sessionStorage.removeItem('archflow_token');
        sessionStorage.removeItem('archflow_refresh_token');
        useTenantStore.getState().exitImpersonation();
        useTenantStore.getState().setRole('viewer');
        sessionStorage.removeItem('archflow_role');
        onSessionEnded();
        set({ user: null, token: null });
        try {
            const { token, refreshToken } = await authApi.login(username, password);
            sessionStorage.setItem('archflow_token', token);
            sessionStorage.setItem('archflow_refresh_token', refreshToken);
            set({ token, loading: false });
            await get().loadUser();
        } catch (e) {
            const details = e && typeof e === 'object' ? (e as { details?: Record<string, unknown> | null }).details : null;
            const code = typeof details?.code === 'string' ? details.code : null;
            set({ loading: false, error: e instanceof Error ? e.message : 'Login failed', errorCode: code });
            throw e;
        }
    },

    logout: async () => {
        try {
            await authApi.logout();
        } catch {
            // ignore logout errors
        }
        sessionStorage.removeItem('archflow_token');
        sessionStorage.removeItem('archflow_refresh_token');
        // A personificação é da sessão de quem saiu: sem isto o próximo login nesta aba seguiria mandando
        // X-Impersonate-Tenant do tenant anterior.
        useTenantStore.getState().exitImpersonation();
        useTenantStore.getState().setRole('viewer');
        sessionStorage.removeItem('archflow_role');
        // Os fluxos em memória são de quem saiu: o próximo login nesta aba não os herda.
        onSessionEnded();
        // A última entrada de cada fluxo também é de quem saiu (QA8).
        clearLastRunInputs();
        set({ user: null, token: null });
    },

    loadUser: async () => {
        const token = get().token;
        if (!token) return;
        set({ loading: true });
        try {
            const res = await authApi.me();
            // Resposta de uma sessão que já acabou (logout, ou outro login, enquanto o /auth/me voava): gravar
            // o usuário e o papel dela por cima da sessão atual deixaria o papel de quem saiu na aba.
            if (get().token !== token) {
                set({ loading: false });
                return;
            }
            set({ user: { ...res, name: res.username, email: res.email ?? '' }, loading: false });
            useTenantStore.getState().setRole(mapRolesToUserRole(res.roles ?? [], tenantDoToken(token)));
        } catch {
            set(get().token === token ? { user: null, loading: false } : { loading: false });
        }
    },

    clearError: () => set({ error: null, errorCode: null }),
    isAuthenticated: () => !!get().token,
}));

/**
 * Um 403 de permissão (o servidor já recusa pelos papéis atuais) relê o `/auth/me`: os botões se ajustam ao papel
 * novo sem F5 (QA8 AU-12). `services/api` só avisa pelo evento — importar este store de lá criaria um ciclo.
 * Limitado a uma releitura a cada 10 s, para uma tela que recebe vários 403 seguidos.
 */
export const FORBIDDEN_EVENT = 'archflow:forbidden';
let ultimaReleitura = 0;
if (typeof window !== 'undefined') {
    window.addEventListener(FORBIDDEN_EVENT, () => {
        const agora = Date.now();
        if (agora - ultimaReleitura < 10_000) return;
        ultimaReleitura = agora;
        void useAuthStore.getState().loadUser();
    });
}
