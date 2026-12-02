/**
 * A proposta de uma aprovação numa linha, para a fila (QA8, RCHFLW-253): pedidos do mesmo nó têm o mesmo título e
 * a mesma descrição, e as linhas ficavam idênticas — o que as distingue é a proposta. Texto vira uma linha só;
 * objeto vira `chave: valor` dos primeiros campos simples; o resto, o JSON compacto. Tudo cortado em `max`.
 */
export function proposalSummary(proposal: unknown, max = 90): string | null {
    if (proposal == null) return null
    let text: string
    if (typeof proposal === 'string') {
        text = proposal
    } else if (typeof proposal === 'object' && !Array.isArray(proposal)) {
        const simples = Object.entries(proposal as Record<string, unknown>)
            .filter(([, v]) => v == null || ['string', 'number', 'boolean'].includes(typeof v))
            .map(([k, v]) => `${k}: ${String(v)}`)
        text = simples.length > 0 ? simples.join(' · ') : safeJson(proposal)
    } else {
        text = safeJson(proposal)
    }
    text = text.replace(/\s+/g, ' ').trim()
    if (text === '') return null
    return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}

function safeJson(value: unknown): string {
    try {
        return JSON.stringify(value) ?? String(value)
    } catch {
        return String(value)
    }
}
