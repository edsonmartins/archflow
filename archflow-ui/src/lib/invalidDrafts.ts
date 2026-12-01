/**
 * Campos do painel com um rascunho que não pôde ir para o documento (QA8 ED-19). O campo de JSON da Decisão mostrava
 * "JSON inválido — ainda não salvo", mas o Salvar gravava o valor válido anterior e dizia "Fluxo salvo com sucesso":
 * depois do F5 a edição tinha sumido sem aviso. O campo se registra aqui enquanto o texto é inválido, e o Salvar e o
 * Executar do editor recusam dizendo qual campo corrigir.
 */
const pendentes = new Map<string, string>()

export function marcarRascunhoInvalido(chave: string, rotulo: string): void {
    pendentes.set(chave, rotulo)
}

export function limparRascunhoInvalido(chave: string): void {
    pendentes.delete(chave)
}

/** Os rótulos dos campos com rascunho inválido, sem repetição. */
export function rascunhosInvalidos(): string[] {
    return [...new Set(pendentes.values())]
}
