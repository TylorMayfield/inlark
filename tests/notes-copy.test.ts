import { describe, expect, it } from 'vitest'
import { copyNote } from '../apps/desktop/src/renderer/src/notes/copy'
import { noteSchema, readMarkdown } from '../apps/desktop/src/renderer/src/notes/markdown'

const copy = (text: string) =>
  copyNote(noteSchema.nodeFromJSON(readMarkdown(text)), (id) =>
    id === 'packing-1a' ? 'Packing' : undefined,
  )

describe('copying a page', () => {
  it('says what each part is and nothing about how it looks', () => {
    const { html, text, files } = copy(`## Cause

The **id** in \`a._id\` is *never* ~~ever~~ <right> & "[here](https://example.com/?a=1&b=2)".

- One
  - Deeper

3. Third

> Quoted

\`\`\`js
if (a < b) {
  go()
}
\`\`\`

---
`)
    expect(html).toBe(
      '<h2>Cause</h2>' +
        '<p>The <strong>id</strong> in <code>a._id</code> is <em>never</em> <s>ever</s> &lt;right&gt; &amp; &quot;<a href="https://example.com/?a=1&amp;b=2">here</a>&quot;.</p>' +
        '<ul><li><p>One</p><ul><li><p>Deeper</p></li></ul></li></ul>' +
        '<ol start="3"><li><p>Third</p></li></ol>' +
        '<blockquote><p>Quoted</p></blockquote>' +
        '<pre><code>if (a &lt; b) {\n  go()\n}</code></pre><hr>',
    )
    expect(html).not.toMatch(/style=|class=|color/)
    expect(text).toContain('## Cause\n\nThe **id** in `a._id`')
    expect(files).toBe(0)
  })

  it('keeps boxes as text', () => {
    const { html, text } = copy('- [ ] To do\n- [x] Done\n')
    expect(html).toBe('<ul><li><p>☐ To do</p></li><li><p>☑ Done</p></li></ul>')
    expect(text).toBe('- [ ] To do\n- [x] Done\n')
  })

  it('only keeps links that open outside inlark', () => {
    const { html, text } = copy(
      'See [Old name](packing-1a.md), [Gone](gone-2b.md), [ABC-1 Fix](https://acme.atlassian.net/browse/ABC-1), [Dana](inlark:contact/c1) and [**T1**](inlark:zephyr/ABC-T1).\n',
    )
    expect(html).toBe(
      '<p>See Packing, Gone, <a href="https://acme.atlassian.net/browse/ABC-1">ABC-1 Fix</a>, Dana and T1.</p>',
    )
    expect(text).toBe(
      'See Packing, Gone, [ABC-1 Fix](https://acme.atlassian.net/browse/ABC-1), Dana and T1.\n',
    )
  })

  it('makes tables real tables', () => {
    const { html } = copy(
      '| A | B |\n| :-- | --: |\n| [x](https://example.com) | [y](inlark:contact/c1) ![z](../files/0a.png) |\n',
    )
    expect(html).toBe(
      '<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td><a href="https://example.com">x</a></td><td>y z</td></tr></tbody></table>',
    )
  })

  it('copies tables that can be edited the same way', () => {
    const { html, text } = copy(
      '| A | B |\n| --- | --: |\n| **x**<br>y | [p](inlark:contact/c1) |\n',
    )
    expect(html).toBe(
      '<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td><strong>x</strong><br>y</td><td>p</td></tr></tbody></table>',
    )
    expect(text).toBe('| A | B |\n| --- | --: |\n| **x**<br>y | p |\n')
  })

  it('counts the files it leaves behind', () => {
    expect(copy('Before\n\n![Screen.png](../files/0a.png)\n\nAfter\n')).toEqual({
      html: '<p>Before</p><p>After</p>',
      text: 'Before\n\nAfter\n',
      files: 1,
    })
    expect(copy('![Screen.png](../files/0a.png)\n')).toEqual({ html: '', text: '', files: 1 })
    expect(copy('')).toEqual({ html: '', text: '', files: 0 })
  })
})
