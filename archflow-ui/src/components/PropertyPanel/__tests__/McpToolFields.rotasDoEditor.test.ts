/**
 * RCHFLW-267: o painel do nó "MCP tool" lia /api/admin/mcp/servers e /api/admin/mcp/servers/{nome}, que o RCHFLW-233
 * fechou para ADMIN. O DESIGNER recebia 403, via "Nenhum servidor MCP configurado" e não escolhia ferramenta. O painel
 * passa a usar as rotas do editor: /api/workflow/mcp-servers e /api/workflow/mcp-servers/{nome}/tools.
 *
 * <p>O teste olha o fetch global — as URLs que saem de verdade —, e a rota de administração responde 403 como no
 * servidor. O Select do Mantine vira um {@code <select>} nativo: o que importa são as opções.</p>
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createElement as h, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string) => k,
    i18n: { language: 'pt-BR', resolvedLanguage: 'pt-BR' },
  }),
}))

type Item = { value: string; label: string }

vi.mock('@mantine/core', async (importOriginal) => {
  const real = await importOriginal<typeof import('@mantine/core')>()
  const { createElement } = await import('react')
  const Select = (props: { label?: string; value?: string | null; data?: Item[]; placeholder?: string }) =>
    createElement('select', { 'data-label': props.label, value: props.value ?? '', 'data-placeholder': props.placeholder,
      onChange: () => {} },
    (props.data ?? []).map(i => createElement('option', { key: i.value, value: i.value }, i.label)))
  return { ...real, Select }
})

import { McpToolFields } from '../fields/McpToolFields'
import type { FlowNodeData } from '../../FlowCanvas/types'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

let root: Root | null = null
let container: HTMLDivElement
const fetchMock = vi.fn(async (url: string | URL | Request) => {
  const u = String(url)
  if (u.includes('/admin/mcp')) {
    return json({ status: 403, error: 'FORBIDDEN', message: 'Administration endpoints require the ADMIN role' }, 403)
  }
  if (u.endsWith('/workflow/mcp-servers')) {
    return json([{ name: 'linktor', transport: 'stdio', command: 'x', url: null, toolCount: 0 }])
  }
  if (u.endsWith('/workflow/mcp-servers/linktor/tools')) {
    return json([{ name: 'send_message', description: 'Envia uma mensagem', inputSchema: {} }])
  }
  return json({}, 404)
})

beforeEach(() => {
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia ??= ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
    dispatchEvent: () => false,
  })) as any
  // O Textarea com autosize do Mantine escuta document.fonts, que o jsdom não tem.
  if (!(document as any).fonts) {
    Object.defineProperty(document, 'fonts', {
      value: { addEventListener() {}, removeEventListener() {} }, configurable: true,
    })
  }
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = null
  container?.remove()
  vi.unstubAllGlobals()
})

async function render(config: Record<string, unknown>) {
  const nodeData: FlowNodeData = { label: 'MCP', componentId: 'mcp-tool', nodeType: 'mcp-tool', status: 'idle', config }
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(h(MantineProvider, null, h(McpToolFields, { nodeData, update: () => {} })))
  })
  await act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve() })
}

function opcoes(label: string): string[] {
  const select = container.querySelector(`select[data-label="editor.properties.fields.${label}"]`)
  return Array.from(select?.querySelectorAll('option') ?? []).map(o => o.value)
}

describe('McpToolFields — rotas do editor (RCHFLW-267)', () => {
  it('lista servidores e ferramentas pelas rotas do editor, sem tocar em /api/admin/mcp', async () => {
    await render({ mcpServer: 'linktor' })

    await vi.waitFor(() => expect(opcoes('mcpServer')).toEqual(['linktor']))
    await vi.waitFor(() => expect(opcoes('tool')).toEqual(['send_message']))
    const urls = fetchMock.mock.calls.map(([u]) => String(u))
    expect(urls.some(u => u.includes('/admin/mcp'))).toBe(false)
    expect(urls.some(u => u.endsWith('/workflow/mcp-servers/linktor/tools'))).toBe(true)
  })
})
