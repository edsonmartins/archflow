import { useTranslation } from 'react-i18next'
import { ActionIcon, Alert, Button, Group, NumberInput, Paper, Select, Switch, TagsInput, Text, TextInput, Textarea } from '@mantine/core'
import { IconInfoCircle, IconPlus, IconTrash } from '@tabler/icons-react'
import { FIELD_STYLES, MONO_INPUT } from '../fieldStyles'
import { getConfig, storedText } from './helpers'
import type { FieldProps } from './FieldProps'
import type { FlowNodeData } from '../../FlowCanvas/types'

/**
 * Um campo do nó Formulário, no formato dos campos do {@code FormData} que a conversa e o chat já usam (RCHFLW-253):
 * o {@code FormStep} do servidor monta o formulário a partir disto.
 */
export interface FormNodeField {
  name:      string
  label?:    string
  type:      FormFieldType
  required?: boolean
  options?:  { value: string; label: string }[]
}

/** Os tipos que o painel oferece — os do pedido; o motor aceita também textarea, checkbox e date. */
export const FORM_FIELD_TYPES = ['text', 'number', 'email', 'select'] as const
export type FormFieldType = typeof FORM_FIELD_TYPES[number]

/** Os campos gravados no nó; um item que não é objeto vira um campo sem nome (o motor o recusa igual). */
export function formFieldsOf(data: Pick<FlowNodeData, 'config'>): FormNodeField[] {
  const raw = data.config?.formFields
  if (!Array.isArray(raw)) return []
  return raw.map((f): FormNodeField => {
    const o = (typeof f === 'object' && f !== null ? f : {}) as Record<string, unknown>
    return {
      name: typeof o.name === 'string' ? o.name : '',
      label: typeof o.label === 'string' ? o.label : undefined,
      type: (typeof o.type === 'string' ? o.type : 'text') as FormFieldType,
      required: o.required === true,
      options: Array.isArray(o.options)
        ? o.options.map(op => (typeof op === 'object' && op !== null
          ? { value: String((op as Record<string, unknown>).value ?? ''), label: String((op as Record<string, unknown>).label ?? (op as Record<string, unknown>).value ?? '') }
          : { value: String(op), label: String(op) }))
        : undefined,
    }
  })
}

/**
 * O que o servidor recusaria no formulário (FormStep.problems): sem campos, campo sem nome, nome repetido, seleção sem
 * opções. Mostrado no painel para quem configura não descobrir só ao executar.
 */
export function formFieldProblems(fields: FormNodeField[]): { index: number; key: string }[] {
  const out: { index: number; key: string }[] = []
  const seen = new Set<string>()
  fields.forEach((f, index) => {
    const name = f.name.trim()
    if (name === '') {
      out.push({ index, key: 'formFieldNoName' })
      return
    }
    if (seen.has(name)) out.push({ index, key: 'formFieldDuplicate' })
    seen.add(name)
    if (f.type === 'select' && (f.options ?? []).length === 0) out.push({ index, key: 'formSelectNoOptions' })
  })
  return out
}

/**
 * Campos do nó Formulário: título, descrição, texto do botão e os campos do formulário que o fluxo pede ao usuário
 * dentro da conversa. A dica diz quando ele roda — só numa execução que traz o {@code conversationId} — e o que os nós
 * seguintes recebem.
 */
export function FormFields({ nodeId, nodeData, update }: FieldProps & { nodeId: string }) {
  const { t } = useTranslation()
  const f = (key: string, opts?: Record<string, unknown>) => t(`editor.properties.fields.${key}`, opts)
  const fields = formFieldsOf(nodeData)
  const problems = formFieldProblems(fields)

  const save = (next: FormNodeField[]) => update('formFields', next.map(clean))
  const patch = (index: number, change: Partial<FormNodeField>) =>
    save(fields.map((field, i) => (i === index ? { ...field, ...change } : field)))
  const add = () => {
    const taken = new Set(fields.map(x => x.name))
    let n = fields.length + 1
    while (taken.has(`campo${n}`)) n++
    save([...fields, { name: `campo${n}`, label: '', type: 'text', required: false }])
  }
  const remove = (index: number) => save(fields.filter((_, i) => i !== index))

  return (
    <>
      <Alert color="blue" variant="light" p="xs" icon={<IconInfoCircle size={14} />} data-testid="form-runs-when">
        <Text size="xs">{f('formRunsWhen', { ref: '${' + nodeId + '.<campo>}' })}</Text>
      </Alert>
      <TextInput
        label={f('formTitle')}
        description={f('formTitleHint')}
        value={storedText(nodeData, 'formTitle')}
        onChange={e => update('formTitle', e.currentTarget.value)}
        size="xs"
        styles={FIELD_STYLES}
        data-testid="form-title-input"
      />
      <Textarea
        label={f('formDescription')}
        description={f('formDescriptionHint')}
        value={storedText(nodeData, 'formDescription')}
        onChange={e => update('formDescription', e.currentTarget.value)}
        autosize minRows={2}
        size="xs"
        styles={FIELD_STYLES}
      />
      <TextInput
        label={f('formSubmitLabel')}
        placeholder={f('formSubmitLabelPlaceholder')}
        value={storedText(nodeData, 'formSubmitLabel')}
        onChange={e => update('formSubmitLabel', e.currentTarget.value)}
        size="xs"
        styles={FIELD_STYLES}
      />
      {/* Prazo próprio deste formulário; vazio = o global do servidor (archflow.approval.timeout). Minutos, como o
          prazo do nó de aprovação. */}
      <NumberInput
        label={f('formTimeout')}
        description={f('formTimeoutHint')}
        placeholder={f('formTimeoutPlaceholder')}
        value={getConfig<number | string>(nodeData, 'formTimeoutMinutes', '')}
        onChange={v => update('formTimeoutMinutes', v)}
        min={1}
        allowNegative={false}
        size="xs"
        styles={FIELD_STYLES}
        data-testid="form-timeout-input"
      />
      <div>
        <Text size="xs" fw={500}>{f('formFields')}</Text>
        <Text size="xs" c="dimmed">{f('formFieldsHint', { ref: '${' + nodeId + '.<campo>}' })}</Text>
      </div>
      {fields.length === 0 && (
        <Alert color="orange" variant="light" p="xs" data-testid="form-no-fields">
          <Text size="xs">{f('formNoFields')}</Text>
        </Alert>
      )}
      {fields.map((field, index) => {
        const mine = problems.filter(p => p.index === index)
        return (
          <Paper key={index} withBorder p="xs" radius="sm" data-testid={`form-field-${index}`}>
            <Group gap={6} align="flex-end" wrap="nowrap">
              <TextInput
                label={f('formFieldName')}
                value={field.name}
                onChange={e => patch(index, { name: e.currentTarget.value })}
                size="xs"
                styles={MONO_INPUT}
                style={{ flex: 1 }}
                data-testid={`form-field-name-${index}`}
              />
              <Select
                label={f('formFieldType')}
                data={FORM_FIELD_TYPES.map(type => ({ value: type, label: f(`formFieldTypes.${type}`) }))}
                value={(FORM_FIELD_TYPES as readonly string[]).includes(field.type) ? field.type : null}
                onChange={v => v && patch(index, { type: v as FormFieldType })}
                allowDeselect={false}
                size="xs"
                styles={FIELD_STYLES}
                style={{ width: 110 }}
                data-testid={`form-field-type-${index}`}
              />
              <ActionIcon
                variant="subtle" color="red" size="md"
                aria-label={f('formRemoveField')}
                title={f('formRemoveField')}
                onClick={() => remove(index)}
                data-testid={`form-field-remove-${index}`}
              >
                <IconTrash size={14} />
              </ActionIcon>
            </Group>
            <TextInput
              mt={6}
              label={f('formFieldLabel')}
              value={field.label ?? ''}
              onChange={e => patch(index, { label: e.currentTarget.value })}
              size="xs"
              styles={FIELD_STYLES}
              data-testid={`form-field-label-${index}`}
            />
            {field.type === 'select' && (
              <TagsInput
                mt={6}
                label={f('formFieldOptions')}
                description={f('formFieldOptionsHint')}
                value={(field.options ?? []).map(o => o.value)}
                onChange={values => patch(index, { options: values.map(v => ({ value: v, label: v })) })}
                size="xs"
                styles={FIELD_STYLES}
                data-testid={`form-field-options-${index}`}
              />
            )}
            <Switch
              mt={8}
              size="xs"
              label={f('formFieldRequired')}
              checked={field.required === true}
              onChange={e => patch(index, { required: e.currentTarget.checked })}
              data-testid={`form-field-required-${index}`}
            />
            {mine.map(p => (
              <Text key={p.key} size="xs" c="red" mt={4} data-testid={`form-field-problem-${index}`}>{f(p.key)}</Text>
            ))}
          </Paper>
        )
      })}
      <Button
        variant="light" size="xs" leftSection={<IconPlus size={14} />}
        onClick={add}
        data-testid="form-add-field"
      >
        {f('formAddField')}
      </Button>
    </>
  )
}

/** O campo como vai ao documento: sem chaves vazias, e as opções só na seleção. */
function clean(field: FormNodeField): FormNodeField {
  const out: FormNodeField = { name: field.name, type: field.type, required: field.required === true }
  if (field.label != null && field.label !== '') out.label = field.label
  if (field.type === 'select') out.options = field.options ?? []
  return out
}
