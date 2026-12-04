import type { MouseEvent } from 'react'

/**
 * Quanto tempo, depois de o diálogo abrir, um clique no fundo escurecido não o fecha (RCHFLW-270).
 *
 * <p>O duplo clique humano (~150 ms entre os cliques) num botão que ABRE um diálogo — "Nova conversa", ou
 * "Aprovar"/"Rejeitar" no detalhe da aprovação — fazia o 2º clique cair no overlay recém-montado, e o Mantine fecha
 * o diálogo no clique fora: ele piscava e sumia, e a ação se perdia sem aviso.</p>
 */
export const CLIQUE_FORA_IGNORADO_MS = 300

/** Quando cada overlay montou. A chave é o elemento: cada abertura monta um novo (o Modal não usa keepMounted). */
const abertoEm = new WeakMap<Element, number>()

/**
 * Ref do overlay: anota o instante da montagem. É uma função só, no módulo — uma ref nova a cada render seria
 * chamada de novo e reiniciaria a janela.
 */
function anotarAbertura(overlay: HTMLDivElement | null): void {
    if (overlay && !abertoEm.has(overlay)) abertoEm.set(overlay, performance.now())
}

/**
 * Engole o clique no overlay enquanto a janela não passou. Precisa ser na captura: o Mantine chama o `onClick` do
 * overlayProps e fecha logo em seguida, sem olhar se o evento foi cancelado. E o clique é engolido, não repassado —
 * um clique que atravessasse o overlay acertaria o botão que está embaixo (o "Aprovar" abriria outra confirmação).
 */
function ignorarCliqueLogoAposAbrir(event: MouseEvent<HTMLDivElement>): void {
    const desde = abertoEm.get(event.currentTarget)
    if (desde !== undefined && performance.now() - desde < CLIQUE_FORA_IGNORADO_MS) {
        event.stopPropagation()
    }
}

/**
 * Props do overlay de todo Modal do app — entram pelo tema (src/theme.ts), que vale também para os diálogos do
 * `@mantine/modals` (confirmAction). Um Modal que passe o próprio `overlayProps` substitui estas, e perde a proteção:
 * nesse caso, espalhe-as junto (`{ ...overlayQueNaoFechaAoAbrir, ... }`).
 */
export const overlayQueNaoFechaAoAbrir = {
    ref: anotarAbertura,
    onClickCapture: ignorarCliqueLogoAposAbrir,
}
