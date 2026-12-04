/**
 * Rótulos que a mesma tela mostra em dois lugares e tinham saído diferentes em português:
 * - RCHFLW-287: título da página "Runner AG-UI" contra o item do menu "AG-UI Runner";
 * - RCHFLW-300: botões "Novo Fluxo" / "Criar Fluxo" (maiúscula no meio da frase) contra o modal "Criar fluxo".
 */
import { describe, it, expect } from 'vitest'
import ptBR from '../locales/pt-BR.json'
import en from '../locales/en.json'

describe('rótulos repetidos na mesma tela', () => {
  it.each([['pt-BR', ptBR], ['en', en]] as const)('%s: o título do AG-UI Runner é o item do menu', (_, d) => {
    expect(d.agui.title).toBe(d.nav.aguiRunner)
  })

  it('pt-BR: "Novo fluxo" e "Criar fluxo" com a mesma caixa do modal', () => {
    expect(ptBR.workflows.newWorkflow).toBe('Novo fluxo')
    expect(ptBR.workflows.createWorkflow).toBe(ptBR.workflows.createModal.title)
  })
})
