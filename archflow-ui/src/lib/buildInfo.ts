/**
 * O rótulo da versão na barra lateral (QA8 RCHFLW-256: era "v1.0" fixo). Release: "v1.6.0"; build da main: o
 * commit ("main · 0a251cf"); fora do Docker (dev, testes): "dev".
 */
export function rotuloDaVersao(build: { version?: string; revision?: string } | undefined
    = typeof __ARCHFLOW_BUILD__ === 'undefined' ? undefined : __ARCHFLOW_BUILD__): string {
    const versao = build?.version?.trim()
    if (versao) return `v${versao.replace(/^v/, '')}`
    const commit = build?.revision?.trim()
    return commit ? `main · ${commit}` : 'dev'
}
