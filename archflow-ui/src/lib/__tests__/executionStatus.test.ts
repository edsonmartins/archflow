import { describe, it, expect } from 'vitest'
import { EXECUTION_STATUS_COLOR, executionPollIntervalMs, isTerminalExecutionStatus } from '../executionStatus'

describe('executionPollIntervalMs', () => {
  it('recarrega enquanto roda', () => {
    expect(executionPollIntervalMs('RUNNING')).toBe(2000)
  })

  it('recarrega também enquanto espera a aprovação — a decisão vem de outra tela', () => {
    expect(executionPollIntervalMs('PAUSED')).toBe(5000)
    expect(executionPollIntervalMs('AWAITING_APPROVAL')).toBe(5000)
  })

  it.each(['COMPLETED', 'FAILED', 'CANCELLED', 'STOPPED', '', null, undefined])(
    'não recarrega em %s', (status) => {
      expect(executionPollIntervalMs(status)).toBeNull()
    })
})

describe('STOPPED (recusada no portão de aprovação)', () => {
  it('é terminal e tem cor própria, distinta de falha e de cancelada', () => {
    expect(isTerminalExecutionStatus('STOPPED')).toBe(true)
    expect(EXECUTION_STATUS_COLOR.STOPPED).toBeDefined()
    expect(EXECUTION_STATUS_COLOR.STOPPED).not.toBe(EXECUTION_STATUS_COLOR.FAILED)
    expect(EXECUTION_STATUS_COLOR.STOPPED).not.toBe(EXECUTION_STATUS_COLOR.CANCELLED)
  })
})

describe('executionSuccessRate (RCHFLW-238)', () => {
  it('concluídas sobre as que terminaram em sucesso ou falha — pausadas, recusadas e canceladas ficam fora', async () => {
    const { executionSuccessRate } = await import('../executionStatus')
    // QA8: 3 concluídas de 5 com 2 pausadas davam 60%.
    expect(executionSuccessRate(['COMPLETED', 'COMPLETED', 'COMPLETED', 'PAUSED', 'PAUSED'])).toBe(1)
    expect(executionSuccessRate(['COMPLETED', 'FAILED', 'STOPPED', 'CANCELLED', 'RUNNING'])).toBe(0.5)
    expect(executionSuccessRate(['PAUSED', 'RUNNING'])).toBeNull()
    expect(executionSuccessRate([])).toBeNull()
  })
})
