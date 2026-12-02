import i18n from 'i18next'

/**
 * `fetch` que traduz a falha de rede (RCHFLW-241). Com o servidor fora do ar o navegador rejeita com um TypeError
 * ("Failed to fetch", "NetworkError when attempting to fetch resource", "Load failed"), e era essa frase crua, em
 * inglês, que aparecia nos alertas de qualquer tela — inclusive no login. Aqui ela vira a frase no idioma da UI, e
 * o erro leva `networkError: true` para quem quiser oferecer "tentar de novo".
 */
export class NetworkError extends Error {
    readonly networkError = true
    readonly status = 0

    constructor(cause: unknown) {
        super(i18n.t('errors.serverUnreachable'))
        this.name = 'NetworkError'
        ;(this as { cause?: unknown }).cause = cause
    }
}

export async function fetchOuFalhaDeRede(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    try {
        return await fetch(input, init)
    } catch (e) {
        // Cancelamento pedido por quem chamou não é rede caída.
        if (e instanceof DOMException && e.name === 'AbortError') throw e
        throw new NetworkError(e)
    }
}

export function isNetworkError(e: unknown): boolean {
    return !!e && typeof e === 'object' && (e as { networkError?: unknown }).networkError === true
}
