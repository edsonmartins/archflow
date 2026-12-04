import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Select, TextInput, Textarea, Text } from '@mantine/core'
import { FIELD_STYLES, MONO_INPUT } from '../fieldStyles'
import { getConfig, storedText } from './helpers'
import type { FieldProps } from './FieldProps'
import { workflowConfigApi } from '../../../services/workflow-config-api'

export function McpToolFields({ nodeData, update }: FieldProps) {
  const { t } = useTranslation()
  const f = (key: string, opts?: Record<string, unknown>) => t(`editor.properties.fields.${key}`, opts)
  const [servers, setServers] = useState<string[]>([])
  const [tools, setTools]     = useState<{ name: string; description: string }[]>([])
  const [loading, setLoading] = useState(false)

  const selectedServer = getConfig(nodeData, 'mcpServer', '') as string
  const selectedTool   = getConfig(nodeData, 'mcpTool',   '') as string

  // Rotas do editor, não as de /api/admin/mcp (RCHFLW-267): aquelas são só do ADMIN desde o RCHFLW-233, e o DESIGNER
  // recebia 403 e via "Nenhum servidor MCP configurado". A lista é a da inspeção MCP (o Linktor quando ligado e os
  // servidores de archflow.mcp.servers); as ferramentas vêm de /api/workflow/mcp-servers/{nome}/tools.
  useEffect(() => {
    workflowConfigApi.getMcpServers()
        .then(list => setServers(list.map(s => s.name)))
        .catch(() => setServers([]))
  }, [])

  useEffect(() => {
    if (!selectedServer) { setTools([]); return }
    setLoading(true)
    workflowConfigApi.getMcpServerTools(selectedServer)
        .then(list => setTools(list.map(t => ({ name: t.name, description: t.description }))))
        .catch(() => setTools([]))
        .finally(() => setLoading(false))
  }, [selectedServer])

  return (
    <>
      <Select
        label={f('mcpServer')}
        value={selectedServer || null}
        onChange={v => { update('mcpServer', v ?? ''); update('mcpTool', '') }}
        size="xs"
        data={servers.map(s => ({ value: s, label: s }))}
        placeholder={servers.length ? f('pickServer') : f('noMcpServers')}
        styles={FIELD_STYLES}
      />
      <Select
        label={f('tool')}
        value={selectedTool || null}
        onChange={v => update('mcpTool', v ?? '')}
        size="xs"
        data={tools.map(tool => ({ value: tool.name, label: tool.name }))}
        searchable
        disabled={!selectedServer || loading}
        placeholder={selectedServer ? (loading ? f('loadingEllipsis') : f('pickTool')) : f('pickServerFirst')}
        styles={FIELD_STYLES}
      />
      {selectedTool && (
        <Text size="xs" c="dimmed" lh={1.4}>
          {tools.find(tool => tool.name === selectedTool)?.description}
        </Text>
      )}
      <Textarea
        label={f('argumentsJson')}
        value={storedText(nodeData, 'mcpArguments')}
        placeholder={f('exampleValue', { value: '{}' })}
        onChange={e => update('mcpArguments', e.currentTarget.value)}
        autosize minRows={3}
        size="xs"
        styles={MONO_INPUT}
        description={f('argumentsHint')}
      />
      <TextInput
        label={f('outputVariable')}
        value={storedText(nodeData, 'mcpOutputVar')}
        placeholder={f('exampleValue', { value: 'toolResult' })}
        onChange={e => update('mcpOutputVar', e.currentTarget.value)}
        size="xs"
        styles={FIELD_STYLES}
      />
    </>
  )
}

// ── Subflow fields ──────────────────────────────────────────────
