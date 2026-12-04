import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert } from '@mantine/core'
import { IconAlertTriangle } from '@tabler/icons-react'
import type { Edge, Node } from '@xyflow/react'
import { disconnectedNodes } from './connectivity'
import type { FlowNodeData } from './types'

/**
 * Aviso do canvas: há nós sem conexão, e a ordem em que eles rodam não aparece na tela (RCHFLW-88).
 *
 * <p>Fecha pelo X (RCHFLW-292): no topo do canvas ele cobre a faixa de nós logo abaixo da barra (o rótulo do LLM Chat
 * sumia) e não havia como tirá-lo sem ligar o nó. Fechado, só volta quando o conjunto de nós soltos muda — um nó novo
 * solto é informação nova. Fechar não libera nada: o Executar continua recusando nó solto ("Execução impedida").</p>
 */
export function DisconnectedNodesWarning({ nodes, edges }: { nodes: Node<FlowNodeData>[]; edges: Edge[] }) {
  const { t } = useTranslation()
  const loose = useMemo(() => disconnectedNodes(nodes, edges), [nodes, edges])
  const [fechadoPara, setFechadoPara] = useState<string | null>(null)
  const chave = loose.map(n => n.id).join('\n')
  if (loose.length === 0 || fechadoPara === chave) return null
  const names = loose.map(n => (n.data?.label ? String(n.data.label) : n.id)).join(', ')
  return (
    <Alert
      data-testid="canvas-disconnected-warning"
      color="yellow"
      variant="light"
      icon={<IconAlertTriangle size={16} />}
      title={t('editor.disconnectedWarning.title')}
      withCloseButton
      closeButtonLabel={t('common.close')}
      onClose={() => setFechadoPara(chave)}
      style={{ maxWidth: 520 }}
    >
      {t('editor.disconnectedWarning.message', { names })}
    </Alert>
  )
}
