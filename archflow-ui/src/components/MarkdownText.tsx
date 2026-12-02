import { createElement, type CSSProperties, type ReactNode } from 'react'
import { parseMarkdown, type Inline } from '../lib/markdownLite'

const CODE_STYLE: CSSProperties = {
  fontFamily: 'var(--font-mono)', fontSize: '0.92em', background: 'var(--color-background-tertiary, rgba(0,0,0,0.05))',
  borderRadius: 4, padding: '0 3px',
}

function renderInlines(inlines: Inline[]): ReactNode[] {
  return inlines.map((inline, i) => {
    if (inline.kind === 'strong') return <strong key={i}>{inline.text}</strong>
    if (inline.kind === 'em') return <em key={i}>{inline.text}</em>
    if (inline.kind === 'code') return <code key={i} style={CODE_STYLE}>{inline.text}</code>
    return <span key={i} style={{ whiteSpace: 'pre-wrap' }}>{inline.text}</span>
  })
}

/** Texto Markdown simples como elementos React (ver lib/markdownLite) — sem HTML injetado. */
export function MarkdownText({ text, style }: { text: string; style?: CSSProperties }) {
  const blocks = parseMarkdown(text)
  return (
    <div data-testid="markdown-text" style={{ lineHeight: 1.55, wordBreak: 'break-word', ...style }}>
      {blocks.map((block, i) => {
        const gap = { margin: i === 0 ? '0 0 6px' : '6px 0' }
        if (block.kind === 'heading') {
          return createElement(`h${Math.min(block.level + 2, 6)}`,
            { key: i, style: { ...gap, fontSize: block.level <= 2 ? '1.1em' : '1em', fontWeight: 600 } },
            ...renderInlines(block.inlines))
        }
        if (block.kind === 'list') {
          const items = block.items.map((item, j) => <li key={j}>{renderInlines(item)}</li>)
          return block.ordered
            ? <ol key={i} style={{ ...gap, paddingLeft: 20 }}>{items}</ol>
            : <ul key={i} style={{ ...gap, paddingLeft: 18 }}>{items}</ul>
        }
        if (block.kind === 'code') {
          return <pre key={i} style={{ ...gap, ...CODE_STYLE, padding: '6px 8px', whiteSpace: 'pre-wrap' }}>{block.text}</pre>
        }
        return <p key={i} style={gap}>{renderInlines(block.inlines)}</p>
      })}
    </div>
  )
}
