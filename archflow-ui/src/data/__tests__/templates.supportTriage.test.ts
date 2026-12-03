/**
 * O template "Customer support triage" — o fluxo das telas do README (e2e/readme/telas.shots.ts).
 *
 * <p>Fixa o que as telas mostram e o que a galeria entrega: a cópia de public/templates e a do pacote são o mesmo
 * template; clonado, as três rotas da decisão chegam como `branch` dentro dos passos (o formato que o motor lê);
 * nenhum nó é de tipo sem executor; e o único pedido do Executar é a base de conhecimento do nó RAG, que fica para
 * o usuário escolher (como no rag-doc-qa). O motor roda o mesmo template em TemplatesEmbutidosSobFalharFechadoTest.</p>
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const apiMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
const workflowApiMock = vi.hoisted(() => ({ create: vi.fn() }))
vi.mock('../../services/api', () => ({ api: apiMock, workflowApi: workflowApiMock }))

import { getTemplate } from '../templates'
import { templateApi } from '../../services/template-api'
import { workflowDataFromDocument, type DocumentStep } from '../../components/FlowCanvas/workflowSerde'
import { isNotExecutableNode } from '../../components/FlowCanvas/constants'
import { runBlockers } from '../../components/FlowCanvas/runReadiness'

const ID = 'support-triage'

async function clonedDocument(): Promise<{ steps: DocumentStep[] }> {
  workflowApiMock.create.mockImplementation(async (body: object) => ({ id: 'wf-1', ...body }))
  await templateApi.clone(ID)
  return workflowApiMock.create.mock.calls.at(-1)![0]
}

beforeEach(() => {
  vi.clearAllMocks()
  templateApi._resetCache()
})

describe('template support-triage', () => {
  it('a cópia de public/templates e a do pacote são o mesmo template, e o índice a lista', () => {
    const dir = resolve(__dirname, '../../../public/templates')
    expect(JSON.parse(readFileSync(resolve(dir, `${ID}.json`), 'utf-8'))).toEqual(getTemplate(ID))
    const index = JSON.parse(readFileSync(resolve(dir, 'index.json'), 'utf-8')) as { templates: { id: string }[] }
    expect(index.templates.map((t) => t.id)).toContain(ID)
  })

  it('clonado, cada rota da decisão é um branch dentro do passo Triage', async () => {
    const doc = await clonedDocument()
    const triage = doc.steps.find((s) => s.id === 's2')!

    expect(triage.componentId).toBe('decision')
    expect(triage.connections.map((c) => `${c.branch}→${c.targetId}`).sort())
      .toEqual(['AUTO→s3', 'ESCALATE→s6', 'REVIEW→s5'])
    expect(doc.steps.flatMap((s) => s.connections)).toHaveLength(8)
  })

  it('nenhum nó sem executor; o Executar só pede a base do nó RAG', async () => {
    const doc = await clonedDocument()
    for (const step of doc.steps) {
      expect(isNotExecutableNode(step), `${step.id} (${step.componentId})`).toBe(false)
    }

    const data = workflowDataFromDocument(doc)
    const blockers = runBlockers(data.steps.map((s) => ({
      id: s.id, label: s.label, componentId: s.componentId, type: s.type, config: s.config,
    })), data.connections)
    expect(blockers.notExecutable).toEqual([])
    expect(blockers.invalidExpressions).toEqual([])
    expect(new Set(blockers.missing.map((m) => m.id))).toEqual(new Set(['s3']))
  })
})
