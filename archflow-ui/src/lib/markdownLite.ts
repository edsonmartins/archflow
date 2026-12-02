/**
 * Markdown mínimo para a saída de um nó (QA8, RCHFLW-252): o LLM responde em Markdown e o painel mostrava
 * `**negrito**`, `# Título` e `- item` crus. Só blocos e marcações simples — títulos, listas, parágrafos, bloco de
 * código, negrito, itálico e código —, viram elementos React (nunca HTML injetado). Link fica como texto.
 */

export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'strong'; text: string }
  | { kind: 'em'; text: string }
  | { kind: 'code'; text: string }

export type Block =
  | { kind: 'heading'; level: number; inlines: Inline[] }
  | { kind: 'paragraph'; inlines: Inline[] }
  | { kind: 'list'; ordered: boolean; items: Inline[][] }
  | { kind: 'code'; text: string }

const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/
const BULLET = /^\s*[-*+]\s+(.*)$/
const ORDERED = /^\s*\d+[.)]\s+(.*)$/
const FENCE = /^\s*```/

/** Se o texto tem marcação Markdown que vale renderizar (senão ele sai como está, em `<pre>`). */
export function looksLikeMarkdown(text: string): boolean {
  return /^\s{0,3}#{1,6}\s/m.test(text) || /\*\*[^*\n]+\*\*/.test(text) || /^\s*[-*+]\s+\S/m.test(text)
    || /^\s*\d+[.)]\s+\S/m.test(text) || /^\s*```/m.test(text)
}

export function parseInlines(text: string): Inline[] {
  const out: Inline[] = []
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|__([^_]+)__|(?<![\w*])\*([^*\n]+)\*(?![\w*])|(?<![\w_])_([^_\n]+)_(?![\w_])/g
  let last = 0
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) out.push({ kind: 'text', text: text.slice(last, m.index) })
    if (m[1] != null) out.push({ kind: 'code', text: m[1] })
    else if (m[2] != null || m[3] != null) out.push({ kind: 'strong', text: (m[2] ?? m[3])! })
    else out.push({ kind: 'em', text: (m[4] ?? m[5])! })
    last = m.index + m[0].length
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) })
  return out
}

export function parseMarkdown(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  let paragraph: string[] = []
  const flushParagraph = () => {
    if (paragraph.length) blocks.push({ kind: 'paragraph', inlines: parseInlines(paragraph.join('\n')) })
    paragraph = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (FENCE.test(line)) {
      flushParagraph()
      const code: string[] = []
      for (i++; i < lines.length && !FENCE.test(lines[i]); i++) code.push(lines[i])
      blocks.push({ kind: 'code', text: code.join('\n') })
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      flushParagraph()
      blocks.push({ kind: 'heading', level: heading[1].length, inlines: parseInlines(heading[2]) })
      continue
    }
    const bullet = BULLET.exec(line)
    const ordered = bullet ? null : ORDERED.exec(line)
    if (bullet || ordered) {
      flushParagraph()
      const isOrdered = !bullet
      const item = parseInlines((bullet ?? ordered)![1])
      const prev = blocks[blocks.length - 1]
      if (prev?.kind === 'list' && prev.ordered === isOrdered) prev.items.push(item)
      else blocks.push({ kind: 'list', ordered: isOrdered, items: [item] })
      continue
    }
    if (line.trim() === '') {
      flushParagraph()
      continue
    }
    paragraph.push(line)
  }
  flushParagraph()
  return blocks
}
