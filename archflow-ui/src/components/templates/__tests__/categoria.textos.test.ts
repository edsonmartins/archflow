/**
 * QA8 RCHFLW-254: nome, resumo e descrição dos modelos (do pacote e do servidor) no idioma da tela.
 */
import { describe, it, expect } from 'vitest'
import i18next from 'i18next'
import ptBR from '../../../i18n/locales/pt-BR.json'
import en from '../../../i18n/locales/en.json'
import { templateCombinaComBusca, textosDoModelo } from '../categoria'
import { templateApi } from '../../../services/template-api'
import type { WorkflowTemplate } from '../../../data/templates'

const i18n = i18next.createInstance()
await i18n.init({ lng: 'pt-BR', fallbackLng: 'pt-BR',
  resources: { 'pt-BR': { translation: ptBR }, en: { translation: en } }, interpolation: { escapeValue: false } })
const t = i18n.t.bind(i18n)
const tEn = i18n.getFixedT('en')

const sac = templateApi.listSync().find((tpl) => tpl.id === 'sac-basic')!
const doServidor: WorkflowTemplate = {
  id: 'customer-support', name: 'Customer Support with RAG', icon: '📄',
  summary: 'Searches the knowledge base you choose…', description: 'Searches the knowledge base you choose…',
  category: 'customer_support', tags: [], complexity: 'starter', steps: [], connections: [],
}

describe('textosDoModelo', () => {
  it('traduz nome, resumo e descrição dos modelos do pacote', () => {
    const textos = textosDoModelo(sac, t)
    expect(textos.nome).toBe('Agente de atendimento ao cliente')
    expect(textos.resumo).toContain('SAC conversacional')
    expect(textos.descricao).toContain('classifica a intenção')
  })

  it('no modelo do servidor a descrição é o resumo traduzido', () => {
    const textos = textosDoModelo(doServidor, t)
    expect(textos.nome).toBe('Atendimento ao cliente com RAG')
    expect(textos.descricao).toBe(textos.resumo)
    expect(textos.resumo).toContain('fila de aprovação')
  })

  it('em inglês mostra o texto original', () => {
    expect(textosDoModelo(sac, tEn).nome).toBe('Customer support agent')
  })

  it('modelo sem tradução — ou um t que não traduz — segue com o texto como veio', () => {
    const novo = { ...doServidor, id: 'plugin-x', name: 'Plugin X', summary: 'S', description: 'D' }
    expect(textosDoModelo(novo, t)).toEqual({ nome: 'Plugin X', resumo: 'S', descricao: 'D' })
    const semTraducao = ((k: string) => k) as unknown as typeof t
    expect(textosDoModelo(sac, semTraducao).nome).toBe(sac.name)
  })

  it('a busca acha pelo nome traduzido e pelo original', () => {
    expect(templateCombinaComBusca(sac, 'atendimento ao cliente', t)).toBe(true)
    expect(templateCombinaComBusca(sac, 'customer support agent', t)).toBe(true)
  })

  // RCHFLW-286: o "Customer support triage" entrou no pacote depois da tradução e ficou em inglês na galeria e no
  // Ctrl+K. Um modelo novo do pacote sem tradução falha aqui, e não na homologação.
  it('todo modelo do pacote tem nome, resumo e descrição traduzidos', () => {
    const doPacote = templateApi.listSync()
    expect(doPacote.map((tpl) => tpl.id)).toContain('support-triage')
    for (const tpl of doPacote) {
      for (const campo of ['name', 'summary', 'description']) {
        const chave = `templates.catalogo.${tpl.id}.${campo}`
        expect(t(chave, { defaultValue: '' }), `pt-BR ${chave}`).not.toBe('')
        expect(tEn(chave, { defaultValue: '' }), `en ${chave}`).not.toBe('')
      }
    }
    expect(textosDoModelo(doPacote.find((tpl) => tpl.id === 'support-triage')!, t).nome)
      .toBe('Triagem de suporte ao cliente')
  })

  it('pt-BR e en têm os mesmos modelos traduzidos', () => {
    const catalogo = (d: unknown) => (d as { templates: { catalogo: Record<string, Record<string, string>> } })
      .templates.catalogo
    const chaves = (d: unknown) => Object.entries(catalogo(d)).map(([id, v]) => `${id}:${Object.keys(v).join(',')}`)
    expect(chaves(en)).toEqual(chaves(ptBR))
  })
})
