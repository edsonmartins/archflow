/**
 * Corpo JSON de uma resposta de sucesso, ou `undefined` quando ela não tem corpo.
 *
 * Várias rotas respondem 200 sem corpo (suspender/ativar/excluir tenant, ligar/desligar modelo global).
 * `response.json()` num corpo vazio lança "Unexpected end of JSON input": a tela mostrava erro e o estado
 * antigo embora o servidor já tivesse gravado, e o admin repetia a ação às cegas (RCHFLW-257). Sem corpo é
 * sucesso sem dado — o mesmo que o 204.
 */
export async function jsonBody<T>(response: Response): Promise<T> {
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    if (!text.trim()) return undefined as T;
    return JSON.parse(text) as T;
}
