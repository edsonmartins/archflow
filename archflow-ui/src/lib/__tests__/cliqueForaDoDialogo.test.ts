/**
 * RCHFLW-270 — o duplo clique humano (~150 ms) num botão que ABRE um diálogo fazia o 2º clique cair no overlay recém-
 * montado, e o Mantine fechava o diálogo: "Nova conversa" piscava e sumia; "Aprovar"/"Rejeitar" no detalhe da
 * aprovação abriam a confirmação e a fechavam, sem decisão. A regra está no tema do app (vale para todo Modal e para os
 * do @mantine/modals): nos primeiros CLIQUE_FORA_IGNORADO_MS o clique fora não fecha; depois, fecha como sempre.
 *
 * <p>Os componentes são os reais, com o tema do app e as transições ligadas, como no navegador.</p>
 *
 * <p>Arquivo .ts (createElement em vez de JSX) porque o vitest.config só inclui *.test.ts.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement as h, act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Button, MantineProvider, Modal } from '@mantine/core'
import { ModalsProvider } from '@mantine/modals'
import { fireEvent, waitFor } from '@testing-library/dom'
import { theme } from '../../theme'
import { confirmAction } from '../confirm'
import { CLIQUE_FORA_IGNORADO_MS } from '../cliqueForaDoDialogo'

let root: Root | null = null
let container: HTMLDivElement

const esperar = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)) })

beforeEach(() => {
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    dispatchEvent: () => false,
  })) as any
})

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = null
  container?.remove()
})

async function montar(filho: ReturnType<typeof h> | null) {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => { root!.render(h(MantineProvider, { theme }, h(ModalsProvider, null, filho))) })
}

const overlay = () => waitFor(() => {
  const found = document.querySelector('.mantine-Modal-overlay')
  expect(found).not.toBeNull()
  return found as HTMLElement
})

describe('clique fora logo depois de abrir (RCHFLW-270)', () => {
  it('Modal: o 2º clique de um duplo clique no botão que o abre não o fecha; um clique fora depois, sim', async () => {
    const fechou = vi.fn()
    function Tela() {
      const [aberto, setAberto] = useState(false)
      return h('div', null,
        h(Button, { onClick: () => setAberto(true), 'data-testid': 'abrir' }, 'Nova conversa'),
        h(Modal, { opened: aberto, onClose: () => { fechou(); setAberto(false) }, title: 'Nova conversa' }, 'corpo'))
    }
    await montar(h(Tela))

    await act(async () => { fireEvent.click(container.querySelector('[data-testid="abrir"]')!) })
    await act(async () => { fireEvent.click(await overlay()) })

    expect(fechou).not.toHaveBeenCalled()

    await esperar(CLIQUE_FORA_IGNORADO_MS + 50)
    await act(async () => { fireEvent.click(document.querySelector('.mantine-Modal-overlay')!) })

    expect(fechou).toHaveBeenCalledTimes(1)
  })

  it('confirmAction: a confirmação que acabou de abrir continua na tela, e decide normalmente', async () => {
    const confirmou = vi.fn()
    await montar(null)

    await act(async () => {
      confirmAction({ title: 'Aprovar solicitação?', message: 'O fluxo segue.', confirmLabel: 'Aprovar',
        onConfirm: confirmou })
    })
    await act(async () => { fireEvent.click(await overlay()) })
    // Fechada, a confirmação teria terminado de sair (200 ms de transição).
    await esperar(250)

    const aprovar = [...document.querySelectorAll('button')].find(b => b.textContent === 'Aprovar')
    expect(aprovar).toBeDefined()
    await act(async () => { aprovar!.click() })
    expect(confirmou).toHaveBeenCalledTimes(1)
  })

  it('confirmAction: passada a janela, o clique fora fecha sem decidir', async () => {
    const confirmou = vi.fn()
    await montar(null)

    await act(async () => {
      confirmAction({ title: 'Rejeitar solicitação?', message: 'O fluxo termina.', confirmLabel: 'Rejeitar',
        onConfirm: confirmou })
    })
    await overlay()
    await esperar(CLIQUE_FORA_IGNORADO_MS + 50)
    await act(async () => { fireEvent.click(document.querySelector('.mantine-Modal-overlay')!) })

    await waitFor(() => expect(document.querySelector('.mantine-Modal-overlay')).toBeNull())
    expect(confirmou).not.toHaveBeenCalled()
  })
})
