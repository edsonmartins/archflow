/**
 * Shared display formatters. These were copy-pasted across half a dozen
 * pages (execution history/detail, dashboard, tool calls, approvals) and
 * had already drifted in precision/null handling — this module is the
 * single source of truth.
 */

/**
 * 950 → "950ms", 8_500 → "8.5s", 65_000 → "1m 5s", 16_387_000 → "4h 33m", 90_000_000 → "1d 1h".
 * Null-safe: returns "—". Acima de uma hora, horas e minutos — antes era "273m 7s" (QA8, RCHFLW-253).
 */
export function formatDuration(ms: number | null | undefined): string {
    if (ms == null) return '—'
    if (ms < 1000) return `${Math.round(ms)}ms`
    const seconds = ms / 1000
    if (seconds < 59.5) return `${seconds.toFixed(seconds >= 10 ? 0 : 1)}s`
    // Arredonda uma vez, no segundo inteiro: arredondar só o resto dava "1m 60s" para 119,6 s.
    const total = Math.round(seconds)
    if (total < 3600) return `${Math.floor(total / 60)}m ${total % 60}s`
    const totalMin = Math.floor(total / 60)
    if (totalMin < 24 * 60) return `${Math.floor(totalMin / 60)}h ${totalMin % 60}m`
    return `${Math.floor(totalMin / 1440)}d ${Math.floor((totalMin % 1440) / 60)}h`
}

/** Locale-aware date+time for an ISO string; returns "—" for missing values. */
export function formatInstant(iso: string | null | undefined, locale: string): string {
    if (!iso) return '—'
    try {
        return new Date(iso).toLocaleString(locale)
    } catch {
        return iso
    }
}

/**
 * O contexto do evento numa linha (`chave=valor; …`, em ordem de chave — o mesmo texto da coluna do CSV).
 * É o que diz a quem o evento pertence: tenant, execução, nome (RCHFLW-164).
 */
export function contextoEmTexto(context: Record<string, string> | null | undefined): string {
    if (!context) return ''
    return Object.keys(context)
        .sort()
        .map((k) => `${k}=${context[k] ?? ''}`)
        .join('; ')
}
