import { useEffect, useId } from 'react'
import { Textarea } from '@mantine/core'
import { MONO_INPUT } from '../fieldStyles'
import { limparRascunhoInvalido, marcarRascunhoInvalido } from '../../../lib/invalidDrafts'

/**
 * O "JSON schema (opcional)" da Entrada/Saída (QA8 ED-19): "isto não é json {" era aceito e salvo sem erro. O texto
 * continua indo para o nó como está (é o que o usuário digitou), mas o campo mostra o erro e o Salvar/Executar do
 * editor recusam enquanto ele não for um objeto JSON.
 */
export function IoSchemaField({ label, description, value, invalidMessage, onChange }: {
  label: string
  description: string
  value: string
  invalidMessage: string
  onChange: (text: string) => void
}) {
  const chave = useId()
  const invalido = value.trim() !== '' && !ehObjetoJson(value)
  useEffect(() => {
    if (invalido) marcarRascunhoInvalido(chave, label)
    else limparRascunhoInvalido(chave)
  }, [invalido, chave, label])
  useEffect(() => () => limparRascunhoInvalido(chave), [chave])
  return (
    <Textarea
      label={label}
      value={value}
      onChange={e => onChange(e.currentTarget.value)}
      autosize minRows={3}
      size="xs"
      styles={MONO_INPUT}
      description={description}
      error={invalido ? invalidMessage : undefined}
      data-testid="io-schema"
    />
  )
}

function ehObjetoJson(texto: string): boolean {
  try {
    const valor: unknown = JSON.parse(texto)
    return valor !== null && typeof valor === 'object' && !Array.isArray(valor)
  } catch {
    return false
  }
}
