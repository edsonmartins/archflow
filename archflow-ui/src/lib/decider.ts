/**
 * Quem decidiu uma aprovação, como a tela mostra (QA8 EX-11): a recusa pelo prazo vinha como "system:timeout", o
 * identificador interno do decisor automático.
 */
export const TIMEOUT_DECIDER = 'system:timeout'

export function quemDecidiu(decidedBy: string | null | undefined, t: (k: string) => string): string {
    if (!decidedBy) return '—'
    return decidedBy === TIMEOUT_DECIDER ? t('approvals.detail.decidedByTimeout') : decidedBy
}
