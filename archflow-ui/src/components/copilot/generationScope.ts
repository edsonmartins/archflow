/**
 * Qual geração do "Gerar com IA" perdeu o editor (RCHFLW-284, QA10 CP-04). O usuário saía do editor no meio da geração
 * ("Descartar e sair"); o resto do lote era recusado (guardEdit), mas, ao fim da execução, a ponte avaliava o canvas que
 * sobrou no store e mostrava "Fluxo montado pelo copilot" na lista de Fluxos, depois de "O fluxo gerado pela IA foi
 * descartado".
 *
 * <p>A ponte numera cada geração e o editor, ao desmontar, marca a que estava em andamento. A rota /editor →
 * /editor/:id (o rascunho que nasce no primeiro nó) não desmonta o editor, então não conta como saída. Fica fora da
 * ponte porque os dois lados o usam, e o editor não depende do componente da ponte.</p>
 */
let current = 0
let abandoned = 0

/** Uma geração começa: devolve o número dela. */
export function startCopilotGeneration(): number {
    current += 1
    return current
}

/** O editor saiu: a geração em andamento perdeu o canvas que montava. */
export function abandonCopilotGeneration(): void {
    abandoned = current
}

/** Esta geração perdeu o editor antes de terminar? */
export function isCopilotGenerationAbandoned(generation: number): boolean {
    return generation === abandoned
}
