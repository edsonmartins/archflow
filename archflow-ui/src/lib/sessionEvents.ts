/**
 * Eventos de sessão entre `services/api` e o auth-store, pelo nome — um importar o outro criaria um ciclo.
 * Módulo sem dependências: os testes que simulam `services/api` não precisam reexportar nada daqui.
 */

/** Disparado depois de cada renovação bem-sucedida do token (o auth-store relê o usuário). */
export const TOKEN_REFRESHED_EVENT = 'archflow:token-refreshed';
