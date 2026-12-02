/**
 * O status mostrado: o servidor manda 'invited' para todo convite não aceito, vencido ou não. Vencido aparece
 * como tal — antes ficava "Convite pendente" com "vale até" uma data já passada (QA8, RCHFLW-251). Revogar
 * continua valendo para ele (a ação olha o status do servidor).
 */
export function statusExibido(r: { status?: unknown; invitationExpiresAt?: unknown }, agora = Date.now()): string {
  const status = String(r.status ?? '')
  if (status !== 'invited' || typeof r.invitationExpiresAt !== 'string') return status
  const vence = Date.parse(r.invitationExpiresAt)
  return Number.isFinite(vence) && vence <= agora ? 'expired' : status
}
