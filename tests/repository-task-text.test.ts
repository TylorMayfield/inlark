import { createElement } from '../apps/desktop/node_modules/react'
import { renderToStaticMarkup } from '../apps/desktop/node_modules/react-dom/server'
import { describe, expect, it } from 'vitest'
import { TaskText } from '../apps/desktop/src/renderer/src/repositories/TaskText'

const render = (text: string) => renderToStaticMarkup(createElement(TaskText, { text }))

describe('task Markdown tables', () => {
  it('optionally highlights fenced code without executing or injecting its contents', () => {
    const html = renderToStaticMarkup(
      createElement(TaskText, {
        text: '```ts\nconst enabled = true;\nconsole.log("<script>unsafe</script>");\n```',
        highlightCode: true,
      }),
    )
    expect(html).toContain('class="syntax-keyword">const</span>')
    expect(html).toContain(
      'class="syntax-string">&quot;&lt;script&gt;unsafe&lt;/script&gt;&quot;</span>',
    )
    expect(html).not.toContain('<script>')
    expect(html).toContain('aria-label="ts code"')
  })
  it('renders a table between adjacent prose with semantic headers and column alignment', () => {
    const html = render(
      'Results:\r\n| Check | Status | Count |\r\n| :--- | :---: | ---: |\r\n| **Types** | `passed` | 12 |\r\nDone.',
    )
    expect(html).toContain('<p>Results:</p>')
    expect(html).toContain('<th scope="col" style="text-align:left">Check</th>')
    expect(html).toContain('<th scope="col" style="text-align:center">Status</th>')
    expect(html).toContain('<td style="text-align:right">12</td>')
    expect(html).toContain('<strong>Types</strong>')
    expect(html).toContain('<code>passed</code>')
    expect(html).toContain('</table></div><p>Done.</p>')
  })

  it('supports optional outer pipes, escaped pipes, and uneven body rows', () => {
    const html = render(
      'Name | Example\n--- | ---\nA\\|B | `x\\|y`\nShort\n\n| A | B |\n| --- | --- |\n| One |\n| Two | Three | Ignored |',
    )
    expect(html.match(/<table>/g)).toHaveLength(2)
    expect(html).toContain('<td style="text-align:left">A|B</td>')
    expect(html).toContain('<code>x|y</code>')
    expect(html).toContain('<p>Short</p>')
    expect(html).toContain('One</td><td style="text-align:left"></td>')
    expect(html).not.toContain('Ignored')
  })

  it('does not treat ordinary pipes or incomplete/mismatched delimiters as tables', () => {
    for (const text of ['a | b', 'a | b\n---', 'a | b\n--- | nope', 'a | b\n--- |']) {
      expect(render(text)).not.toContain('<table>')
    }
    expect(render('| A |\n| --- |')).toContain('<table>')
  })

  it('keeps table examples literal inside closed and streaming code fences', () => {
    const table = '| A | B |\n| --- | --- |\n| one | two |'
    for (const fence of ['```', '~~~', '````']) {
      for (const end of ['', `\n${fence}`]) {
        const html = render(`${fence}md\n${table}${end}`)
        expect(html).toContain(`<pre><code>${table}</code></pre>`)
        expect(html).not.toContain('<table>')
      }
    }
  })

  it('escapes model HTML and preserves headings, lists and code after tables', () => {
    const html = render(
      '# Results\n\n| A | B |\n| --- | --- |\n| <script>alert(1)</script> | **`safe`** |\n\n- First\n- Second\n\n```ts\nconst x = "<tag>"\n```',
    )
    expect(html).toContain('<h3>Results</h3>')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
    expect(html).toContain('<strong><code>safe</code></strong>')
    expect(html).toContain('<ul><li>First</li><li>Second</li></ul>')
    expect(html).toContain('<pre><code>const x = &quot;&lt;tag&gt;&quot;</code></pre>')
  })
})
