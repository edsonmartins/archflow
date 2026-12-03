import type { ExecutionSummary } from '../services/api'

/** Estados da execução que pedem alguém: falhou, ou está parada esperando uma aprovação. */
const ATTENTION_STATUSES = new Set(['FAILED', 'PAUSED'])

/**
 * Os fluxos que "pedem atenção" na lista (QA8, RCHFLW-252): aqueles cuja execução mais recente falhou ou está
 * pausada. O cartão contava fluxos com `status` 'failed'/'paused', mas o fluxo só tem draft/active/archived — o
 * estado de falha ou pausa é da execução —, e o número ficava sempre em 0.
 */
export function workflowsNeedingAttention(executions: readonly ExecutionSummary[]): Set<string> {
    const latest = new Map<string, ExecutionSummary>()
    for (const e of executions) {
        if (!e.workflowId) continue
        const seen = latest.get(e.workflowId)
        if (!seen || (e.startedAt ?? '') > (seen.startedAt ?? '')) latest.set(e.workflowId, e)
    }
    const ids = new Set<string>()
    for (const [id, e] of latest) if (ATTENTION_STATUSES.has(String(e.status).toUpperCase())) ids.add(id)
    return ids
}
