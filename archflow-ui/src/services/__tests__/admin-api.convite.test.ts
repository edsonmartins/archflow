/**
 * RCHFLW-298: o status do convite traz o nome cadastrado do workspace (`workspaceName`) além do id (`workspace`); a
 * página de aceite mostrava o id ("qa8-cliente", "__default__").
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { invitationStatus } from '../admin-api'

afterEach(() => {
  vi.unstubAllGlobals()
})

function responde(corpo: unknown) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(corpo), { status: 200 })))
}

describe('invitationStatus', () => {
  it('repassa o nome do workspace junto do id', async () => {
    responde({ status: 'VALID', email: 'c***@empresa.com', workspace: 'qa8-cliente', workspaceName: 'QA8 Cliente' })
    await expect(invitationStatus('u-1.segredo')).resolves.toEqual({
      status: 'VALID', email: 'c***@empresa.com', workspace: 'qa8-cliente', workspaceName: 'QA8 Cliente',
    })
  })

  it('sem nome (tenant sem cadastro): só o id, como antes', async () => {
    responde({ status: 'VALID', email: 'c***@empresa.com', workspace: '__default__' })
    await expect(invitationStatus('u-1.segredo')).resolves.toEqual({
      status: 'VALID', email: 'c***@empresa.com', workspace: '__default__',
    })
  })
})
