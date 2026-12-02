import { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { notifications } from '@mantine/notifications';
import { useAuthStore } from '../stores/auth-store';
import { useTenantStore, type UserRole } from '../stores/useTenantStore';
import { loginPathFor } from '../lib/sessionNavigation';
import { hasValidToken } from '../lib/sessaoAtiva';

interface Props {
    children: React.ReactNode;
    requiredRole?: UserRole;
}

// Uma busca do usuário por vez: as rotas de Administração aninham ProtectedRoutes, e cada um montaria a sua.
let carregandoUsuario: Promise<void> | null = null;
function carregarUsuario(): Promise<void> {
    carregandoUsuario ??= useAuthStore.getState().loadUser().finally(() => { carregandoUsuario = null; });
    return carregandoUsuario;
}

/**
 * Sem a função pedida: volta ao início, mas dizendo por quê — antes o redirecionamento era mudo e parecia um
 * link quebrado (QA8, RCHFLW-251). Id fixo: o StrictMode e as rotas aninhadas não empilham o aviso.
 */
function SemPermissao({ path }: { path: string }) {
    const { t } = useTranslation();
    useEffect(() => {
        notifications.show({ id: 'rota-sem-permissao', color: 'orange', message: t('common.forbiddenRoute', { path }) });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return <Navigate to="/" replace />;
}

export default function ProtectedRoute({ children, requiredRole }: Props) {
    const isAuthenticated = useAuthStore((s) => s.isAuthenticated());
    const hasUser = useAuthStore((s) => s.user !== null);
    const { currentRole, impersonating } = useTenantStore();
    const location = useLocation();
    const sessionOk = isAuthenticated && hasValidToken();
    const hasAccess = !requiredRole ||
        currentRole === 'superadmin' ||
        currentRole === requiredRole ||
        (requiredRole === 'tenant_admin' && impersonating !== null);
    // Recusa só depois de reler o /auth/me: o papel guardado na aba pode ser anterior a uma promoção feita por
    // outro admin, e o usuário promovido que abre /admin não deve ser mandado embora (QA8, RCHFLW-251).
    const [papelRelido, setPapelRelido] = useState(false);

    // Depois de um F5 o token volta do sessionStorage, mas o usuário só era buscado dentro do login(): a barra
    // lateral perdia o bloco do usuário e o único botão Sair (RCHFLW-144). Com sessão e sem usuário, busca.
    useEffect(() => {
        if (sessionOk && !hasUser) void carregarUsuario();
    }, [sessionOk, hasUser]);

    useEffect(() => {
        if (!sessionOk || hasAccess || papelRelido) return;
        let ativo = true;
        void carregarUsuario().finally(() => { if (ativo) setPapelRelido(true); });
        return () => { ativo = false; };
    }, [sessionOk, hasAccess, papelRelido]);

    if (!sessionOk) {
        // Guarda a página pedida: depois de entrar, o login volta para ela (RCHFLW-188).
        return <Navigate to={loginPathFor(`${location.pathname}${location.search}${location.hash}`)} replace />;
    }

    if (!hasAccess) {
        return papelRelido ? <SemPermissao path={location.pathname} /> : null;
    }

    return <>{children}</>;
}
