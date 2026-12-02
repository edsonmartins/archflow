/** RCHFLW-266 (sobra do 199): só /executions falhando não apaga os números de fluxos no Início. */
import { describe, it, expect, beforeEach } from 'vitest'
import { useWorkflowStore } from '../../stores/workflow-store'

describe('workflow-store — estado de cada lista', () => {
  beforeEach(() => useWorkflowStore.setState({ workflowsStatus: 'idle', executionsStatus: 'idle' }))

  it('falha em executions marca só executionsStatus', async () => {
    const { executionApi } = await import('../../services/api')
    const original = executionApi.list
    ;(executionApi as any).list = async () => { throw new Error('boom') }
    try {
      useWorkflowStore.setState({ workflowsStatus: 'loaded' })
      await useWorkflowStore.getState().fetchExecutions()
      expect(useWorkflowStore.getState().executionsStatus).toBe('failed')
      expect(useWorkflowStore.getState().workflowsStatus).toBe('loaded')
    } finally {
      ;(executionApi as any).list = original
    }
  })
})
