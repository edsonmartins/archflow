/** QA8 ED-10: o aviso de desfecho do "Gerar com IA" mostrava o Markdown cru do modelo. */
import { describe, it, expect, vi } from 'vitest'
vi.mock('@copilotkit/react-core/v2', () => ({ useAgent: () => ({}), useCopilotKit: () => ({}) }))
import { semMarkdown } from '../CopilotGenerateBridge'

describe('semMarkdown', () => {
  it('tira negrito, títulos, marcadores e código, e junta as linhas', () => {
    expect(semMarkdown('**Resumo do que foi construído:**\n1. **Entrada** de ticket\n- `llm-chat` classifica\n## Fim'))
      .toBe('Resumo do que foi construído: Entrada de ticket llm-chat classifica Fim')
  })
})
