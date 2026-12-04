import { useEffect, useId, useState } from 'react'
import { NumberInput, type NumberInputProps } from '@mantine/core'
import { limparRascunhoInvalido, marcarRascunhoInvalido } from '../../../lib/invalidDrafts'

/**
 * Campo numérico que só grava inteiro — o "Tokens máx." do LLM Chat, do agente e dos padrões do fluxo (RCHFLW-279).
 *
 * <p>Com {@code allowDecimal={false}} o Mantine descarta a vírgula e o ponto enquanto se digita, então "12,7" virava
 * 127 no campo e no fluxo: dez vezes o valor, sem aviso. Aqui o decimal aparece como foi digitado, não é gravado, o
 * campo mostra o erro e o Salvar/Executar do editor recusam enquanto ele estiver lá — o mesmo caminho do JSON inválido
 * (lib/invalidDrafts, QA8 ED-19).</p>
 */
export function IntegerNumberInput({ label, onChange, decimalError, error, ...props }:
  Omit<NumberInputProps, 'onChange' | 'allowDecimal' | 'label'> & {
    label: string
    onChange: (value: number | string) => void
    /** A frase do erro enquanto o campo tem um número com casas decimais. */
    decimalError: string
  }) {
  const chave = useId()
  const [decimal, setDecimal] = useState(false)
  useEffect(() => {
    if (decimal) marcarRascunhoInvalido(chave, label)
    else limparRascunhoInvalido(chave)
  }, [decimal, chave, label])
  useEffect(() => () => limparRascunhoInvalido(chave), [chave])

  return (
    <NumberInput
      {...props}
      label={label}
      error={decimal ? decimalError : error}
      onChange={v => {
        if (typeof v === 'number' && !Number.isInteger(v)) {
          setDecimal(true)
          return
        }
        setDecimal(false)
        onChange(v)
      }}
    />
  )
}
