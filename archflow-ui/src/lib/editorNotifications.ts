import type { NotificationData } from '@mantine/notifications'

/**
 * Onde ficam os avisos do editor que não fecham sozinhos (RCHFLW-230, opção (c) decidida em 30/11).
 *
 * <p>No canto superior direito, padrão do app, eles cobriam os botões do cabeçalho do editor — "Executar", "Gerar com
 * IA" — até serem fechados à mão. Embaixo à esquerda cobriam "Administração" e "Sair" do menu (medido); embaixo ao
 * centro ficam sobre o canvas, que se arrasta, sem botão por baixo (zoom à esquerda, minimapa e bolha do Copilot à
 * direita). Só esses avisos mudam de lugar; os das outras telas e os que fecham sozinhos continuam no padrão.</p>
 */
export const EDITOR_PERSISTENT_NOTIFICATION_POSITION: NonNullable<NotificationData['position']> = 'bottom-center'
