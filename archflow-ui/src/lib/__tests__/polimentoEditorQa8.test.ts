/** QA8 (RCHFLW-252): polimento do editor e da lista de fluxos — as regras puras. */
import { describe, it, expect, beforeEach, beforeAll } from 'vitest'
import i18next from 'i18next'
import { matchesSearch, searchKey } from '../searchText'
import { workflowsNeedingAttention } from '../workflowAttention'
import { clearLastRunInputs, loadLastRunInput, saveLastRunInput } from '../runInput'
import { sameFlowContent } from '../documentDiff'
import { mensagemDeYamlInvalido } from '../errorMessage'
import { looksLikeMarkdown, parseMarkdown, parseInlines } from '../markdownLite'
import { runHttpErrorMessage } from '../../services/agui-client'
import { flowContentChanged } from '../../components/FlowCanvas/flowContentChanged'
import { cascadePosition } from '../../components/FlowCanvas/nodePlacement'
import { runBlockers, runBlockersMessage } from '../../components/FlowCanvas/runReadiness'
import type { ExecutionSummary } from '../../services/api'
import ptBR from '../../i18n/locales/pt-BR.json'
import en from '../../i18n/locales/en.json'

const t = (k: string, o?: Record<string, unknown>) => `${k}${o && Object.keys(o).length ? JSON.stringify(o) : ''}`

describe('busca da lista sem acento', () => {
  it('"devolucao" acha "Devolução", e caixa não importa', () => {
    expect(searchKey('Devolução')).toBe('devolucao')
    expect(matchesSearch('devolucao', 'Devolução de pedido')).toBe(true)
    expect(matchesSearch('DEVOLUÇÃO', 'devolucao')).toBe(true)
    expect(matchesSearch('troca', 'Devolução', 'sem descrição')).toBe(false)
    expect(matchesSearch('  ', 'qualquer')).toBe(true)
  })
})

describe('"Pedem atenção" vem da última execução de cada fluxo', () => {
  const ex = (workflowId: string, status: string, startedAt: string) =>
    ({ id: `${workflowId}-${startedAt}`, workflowId, status, startedAt }) as ExecutionSummary
  it('falhou ou pausada na mais recente conta; uma falha antiga já resolvida não', () => {
    const ids = workflowsNeedingAttention([
      ex('a', 'FAILED', '2026-11-30T10:00:00Z'),
      ex('b', 'FAILED', '2026-11-30T09:00:00Z'), ex('b', 'COMPLETED', '2026-11-30T11:00:00Z'),
      ex('c', 'PAUSED', '2026-11-30T12:00:00Z'),
      ex('d', 'RUNNING', '2026-11-30T12:00:00Z'),
    ])
    expect([...ids].sort()).toEqual(['a', 'c'])
  })
})

describe('entrada lembrada do Executar é esquecida no Sair', () => {
  beforeEach(() => sessionStorage.clear())
  it('apaga a de todos os fluxos e não toca nas outras chaves', () => {
    saveLastRunInput('wf-1', '{"cpf":"123"}')
    saveLastRunInput('wf-2', 'texto')
    sessionStorage.setItem('archflow_outra', 'fica')
    clearLastRunInputs()
    expect(loadLastRunInput('wf-1')).toBe('')
    expect(loadLastRunInput('wf-2')).toBe('')
    expect(sessionStorage.getItem('archflow_outra')).toBe('fica')
  })
})

describe('Publicar sem mudança', () => {
  it('mesmo conteúdo, com updatedAt/status e ordem de chaves diferentes, é igual', () => {
    const a = { id: 'w', updatedAt: '1', status: 'draft', metadata: { name: 'F', version: '1' }, steps: [{ id: 's' }] }
    const b = { steps: [{ id: 's' }], metadata: { version: '1', name: 'F' }, id: 'w', updatedAt: '2', status: 'active' }
    expect(sameFlowContent(a, b)).toBe(true)
    expect(sameFlowContent(a, { ...b, steps: [{ id: 't' }] })).toBe(false)
    expect(sameFlowContent(a, null)).toBe(false)
  })
})

describe('Salvar YAML: recusas do servidor em português', () => {
  const erro = (message: string) => Object.assign(new Error(message), { details: { error: message } })
  it('YAML vazio, id trocado e falha de parse viram as chaves do editor', () => {
    expect(mensagemDeYamlInvalido(erro('YAML payload is empty'), t)).toBe('editor.yamlEmpty')
    expect(mensagemDeYamlInvalido(erro("YAML id 'x' does not match URL id 'y'"), t))
      .toBe('editor.yamlIdMismatch{"yamlId":"x","urlId":"y"}')
    expect(mensagemDeYamlInvalido(erro('Failed to parse YAML payload: boom'), t)).toBe('editor.yamlInvalid{"reason":"boom"}')
    expect(mensagemDeYamlInvalido(erro('outra coisa'), t)).toBe('outra coisa')
  })
})

describe('falha HTTP ao iniciar o run', () => {
  // O agui-client traduz pelo i18next global; cimode devolve a chave.
  beforeAll(async () => { await i18next.init({ lng: 'cimode' }) })
  it('403/404/5xx com frase própria; os outros com a frase do servidor', () => {
    expect(runHttpErrorMessage(403, '')).toBe('editor.notif.runHttpForbidden')
    expect(runHttpErrorMessage(404, '')).toBe('editor.notif.runHttpNotFound')
    expect(runHttpErrorMessage(502, '<html>')).toBe('editor.notif.runHttpServer')
    expect(runHttpErrorMessage(400, '{"error":"fluxo inválido"}')).toBe('fluxo inválido')
    expect(runHttpErrorMessage(400, '')).toBe('editor.notif.runHttpOther')
  })
})

describe('aviso "Execução impedida" só fecha quando o conteúdo muda', () => {
  const data = { label: 'A' }
  const nodes = [{ id: 'a', type: 'shaped', position: { x: 0, y: 0 }, data }]
  const edges = [{ id: 'e', source: 'a', target: 'b' }]
  it('seleção e posição não contam; dados, nó novo e aresta nova contam', () => {
    const base = { nodes, edges }
    expect(flowContentChanged(base, { nodes: [{ ...nodes[0], selected: true, position: { x: 9, y: 9 } }], edges }))
      .toBe(false)
    expect(flowContentChanged(base, { nodes, edges: [{ ...edges[0], selected: true }] })).toBe(false)
    expect(flowContentChanged(base, { nodes: [{ ...nodes[0], data: { label: 'B' } }], edges })).toBe(true)
    expect(flowContentChanged(base, { nodes: [...nodes, { ...nodes[0], id: 'c' }], edges })).toBe(true)
    expect(flowContentChanged(base, { nodes, edges: [{ ...edges[0], target: 'c' }] })).toBe(true)
  })
})

describe('paleta em cascata', () => {
  it('o 4º nó não cai sobre o 1º', () => {
    const start = { x: 100, y: 100 }
    const placed: { position: { x: number; y: number } }[] = []
    for (let i = 0; i < 5; i++) placed.push({ position: cascadePosition(start, placed) })
    const keys = placed.map(p => `${p.position.x},${p.position.y}`)
    expect(new Set(keys).size).toBe(5)
    expect(placed[0].position).toEqual(start)
  })
})

describe('RAG/busca vetorial: o aviso cita a Base de conhecimento', () => {
  it('sem base e sem vector store, a frase diz que escolher a base dispensa os campos', () => {
    const blockers = runBlockers([{ id: 'r', label: 'RAG', componentId: 'rag', type: 'rag', config: {} }])
    expect(blockers.knowledgeBaseAlternative).toEqual(['RAG'])
    expect(runBlockersMessage(t, blockers)).toContain('editor.notif.runBlockedOrKnowledgeBase')
    const comBase = runBlockers([{ id: 'r', label: 'RAG', componentId: 'rag', type: 'rag', config: { knowledgeBaseId: 'kb' } }])
    expect(comBase.knowledgeBaseAlternative).toBeUndefined()
  })
})

describe('Markdown da saída do nó', () => {
  it('reconhece e separa blocos e marcações', () => {
    expect(looksLikeMarkdown('texto simples')).toBe(false)
    expect(looksLikeMarkdown('## Resumo\n- um')).toBe(true)
    const blocks = parseMarkdown('# Título\n\nUm **forte** e `code`.\n\n- a\n- b\n\n1. x\n```\nraw *x*\n```')
    expect(blocks.map(b => b.kind)).toEqual(['heading', 'paragraph', 'list', 'list', 'code'])
    expect(parseInlines('a **b** _c_ `d`').map(i => i.kind)).toEqual(['text', 'strong', 'text', 'em', 'text', 'code'])
  })
})

describe('as chaves novas existem nos dois idiomas', () => {
  const get = (o: unknown, path: string) => path.split('.').reduce<any>((acc, k) => acc?.[k], o)
  it.each([
    'workflows.toggleError', 'workflows.toggleErrorMsg', 'workflows.toggleErrorNotFound', 'workflows.toggleErrorForbidden',
    'editor.notif.runBlockedOrKnowledgeBase', 'editor.notif.runHttpForbidden', 'editor.notif.runHttpNotFound',
    'editor.notif.runHttpServer', 'editor.notif.runHttpOther', 'editor.notif.runHttpEmpty', 'editor.outline.emptyReadonly',
    'editor.publish.errorNotFound', 'editor.publish.errorForbidden', 'editor.publish.errorUnknown',
    'editor.publish.unchanged', 'editor.yamlEmpty', 'editor.yamlIdMismatch',
  ])('%s', (key) => {
    expect(typeof get(ptBR, key)).toBe('string')
    expect(typeof get(en, key)).toBe('string')
  })
})
