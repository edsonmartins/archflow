/**
 * Texto de busca sem caixa e sem acento (QA8, RCHFLW-252): "devolucao" não achava o fluxo "Devolução", porque a lista
 * comparava só com toLowerCase.
 */
export function searchKey(text: string | null | undefined): string {
    return (text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
}

/** Se algum dos textos contém a busca, ignorando caixa e acento. Busca vazia casa com tudo. */
export function matchesSearch(query: string, ...texts: (string | null | undefined)[]): boolean {
    const q = searchKey(query)
    if (!q) return true
    return texts.some(text => searchKey(text).includes(q))
}
