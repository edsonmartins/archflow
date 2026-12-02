import { tokenExpiresAt } from '../services/api';

/**
 * Sessão utilizável: access token válido, OU expirado mas com refresh token
 * (o interceptor da API renova na próxima chamada). Presença sozinha deixava
 * sessões mortas navegarem até o primeiro 401.
 *
 * <p>Usada pelo ProtectedRoute (deixa entrar) e pelo /login (manda para dentro quem já está logado) — a mesma
 * regra nos dois, senão um mandaria para o outro em laço.</p>
 */
export function hasValidToken(): boolean {
    const token = sessionStorage.getItem('archflow_token');
    if (!token) return false;
    const expiresAt = tokenExpiresAt(token);
    if (expiresAt === null || expiresAt > Date.now()) return true;
    return !!sessionStorage.getItem('archflow_refresh_token');
}
