import { Fragment, type ReactNode } from 'react'
import { CodeBlock } from '../tasks/CodeBlock'

function inline(text: string) {
  return text
    .split(/(`[^`]+`|\*\*[^*]+\*\*|\\[\\|])/g)
    .map((part, i) =>
      part.startsWith('`') ? (
        <code key={i}>{part.slice(1, -1).replace(/\\\|/g, '|')}</code>
      ) : part.startsWith('**') ? (
        <strong key={i}>{inline(part.slice(2, -2))}</strong>
      ) : (
        <Fragment key={i}>{part.replace(/\\([\\|])/g, '$1')}</Fragment>
      ),
    )
}

/** Split on unescaped pipes, keeping optional outer pipes out of the cell count. */
function cells(line: string): string[] | null {
  const result: string[] = []
  let cell = ''
  for (let i = 0; i < line.length; i++) {
    const char = line[i]!
    if (char === '\\' && i + 1 < line.length) cell += char + line[++i]
    else if (char === '|') {
      result.push(cell.trim())
      cell = ''
    } else cell += char
  }
  if (!result.length) return null
  result.push(cell.trim())
  if (!result[0]) result.shift()
  if (!result.at(-1)) result.pop()
  return result
}

function tableHeader(lines: string[], at: number) {
  const header = cells(lines[at] ?? '')
  const divider = cells(lines[at + 1] ?? '')
  if (
    !header?.length ||
    !divider ||
    header.length !== divider.length ||
    !divider.every((cell) => /^:?-+:?$/.test(cell))
  )
    return null
  const align = divider.map((cell) =>
    cell.endsWith(':') ? (cell.startsWith(':') ? 'center' : 'right') : 'left',
  ) as ('left' | 'center' | 'right')[]
  return { header, align }
}

function fence(line: string) {
  return /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
}

/** Small Markdown renderer using React text nodes; model output never becomes HTML. */
export function TaskText({
  text,
  highlightCode = false,
}: {
  text: string
  highlightCode?: boolean
}) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const blocks: ReactNode[] = []
  let prose: string[] = []
  function flush() {
    const content = prose.join('\n').trim()
    prose = []
    if (!content) return
    for (const paragraph of content.split(/\n\s*\n/)) {
      const key = blocks.length
      blocks.push(
        /^#{1,6} /.test(paragraph) ? (
          <h3 key={key}>{inline(paragraph.replace(/^#{1,6} /, ''))}</h3>
        ) : paragraph.split('\n').every((line) => /^[-*] /.test(line)) ? (
          <ul key={key}>
            {paragraph.split('\n').map((line, i) => (
              <li key={i}>{inline(line.slice(2))}</li>
            ))}
          </ul>
        ) : (
          <p key={key}>{inline(paragraph)}</p>
        ),
      )
    }
  }
  for (let at = 0; at < lines.length;) {
    const marker = fence(lines[at]!)
    if (marker) {
      flush()
      const language = lines[at]!.trim().slice(marker.length).trim().split(/\s/)[0] ?? ''
      const code: string[] = []
      at++
      const closing = new RegExp(`^ {0,3}${marker[0]}{${marker.length},}\\s*$`)
      while (at < lines.length && !closing.test(lines[at]!)) code.push(lines[at++]!)
      if (at < lines.length) at++
      blocks.push(
        highlightCode ? (
          <CodeBlock key={blocks.length} code={code.join('\n')} language={language} />
        ) : (
          <pre key={blocks.length}>
            <code>{code.join('\n')}</code>
          </pre>
        ),
      )
      continue
    }
    const table = tableHeader(lines, at)
    if (!table) {
      prose.push(lines[at++]!)
      continue
    }
    flush()
    at += 2
    const rows: string[][] = []
    while (at < lines.length && lines[at]!.trim() && !fence(lines[at]!)) {
      if (/^ {0,3}(?:#{1,6} |[-*+] |\d+[.)] |>|---+$)/.test(lines[at]!)) break
      const row = cells(lines[at]!)
      if (!row) break
      rows.push(row)
      at++
    }
    blocks.push(
      <div
        key={blocks.length}
        className="repo-codex-table-scroll"
        role="region"
        aria-label="Markdown table"
        tabIndex={0}
      >
        <table>
          <thead>
            <tr>
              {table.header.map((cell, i) => (
                <th key={i} scope="col" style={{ textAlign: table.align[i] }}>
                  {inline(cell)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                {table.header.map((_, j) => (
                  <td key={j} style={{ textAlign: table.align[j] }}>
                    {inline(row[j] ?? '')}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>,
    )
  }
  flush()
  return <div className="repo-codex-prose">{blocks}</div>
}
