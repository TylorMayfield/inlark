import { describe, expect, it } from 'vitest'
import {
  noteSchema,
  readMarkdown,
  writeMarkdown,
} from '../apps/desktop/src/renderer/src/notes/markdown'

const again = (text: string) => writeMarkdown(noteSchema.nodeFromJSON(readMarkdown(text)))
type Json = { type: string; attrs?: object; content?: Json[]; text?: string; marks?: Json[] }
const p = (...content: Json[]): Json => ({ type: 'paragraph', content })
const t = (text: string, ...marks: string[]): Json => ({
  type: 'text',
  text,
  ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}),
})
const doc = (...content: Json[]) => noteSchema.nodeFromJSON({ type: 'doc', content })
const kept = (...content: Json[]) => {
  const before = doc(...content)
  const text = writeMarkdown(before)
  expect(noteSchema.nodeFromJSON(readMarkdown(text)).toJSON(), text).toEqual(before.toJSON())
  // Opening and saving a page again changes nothing.
  expect(again(text)).toBe(text)
  return text
}

describe('notes as Markdown', () => {
  it('writes what other Markdown apps read', () => {
    const text = `# Trip

Some **bold**, *slanted*, ~~gone~~ and \`code\`, with [a link](https://example.com/a_b).

- One
- Two
  - Deeper

1. First
2. Second

- [ ] To do
- [x] Done

> Quoted

\`\`\`ts
const a = '**'
\`\`\`

---

![Map \\[old\\].png](../files/0a.png)

See [Packing list](packing-1a.md).
`
    expect(again(text)).toBe(text)
  })

  it('keeps text that looks like Markdown as text', () => {
    for (const line of [
      '# not a heading',
      '- not a list',
      '+ not a list',
      '1. not a list',
      '2) not a list',
      '> not a quote',
      '--- ',
      '===',
      '***',
      '```',
      '~~~',
      '| a | b |',
      '[ ] not a task',
      '[link](https://example.com)',
      '![picture](../files/a.png)',
      '*stars* _lines_ `ticks` ~~waves~~ a_b_c',
      '<b>not HTML</b> <https://example.com>',
      '1.',
      '2)',
      '+',
      '&nbsp; &amp; &#32; AT&T a & b',
      'back\\slash \\* \\',
      '    four spaces',
      '\ttab',
      'C:\\Users\\me',
    ].map((line) => line.trimEnd())) {
      kept(p(t(line)))
      kept(p(t('first'), { type: 'hardBreak' }, t(line)))
      kept({ type: 'bulletList', content: [{ type: 'listItem', content: [p(t(line))] }] })
      kept({ type: 'blockquote', content: [p(t(line))] })
    }
    kept({ type: 'heading', attrs: { level: 2 }, content: [t('About C #')] })
  })

  it('keeps empty lines, but not the one the editor adds at the end', () => {
    kept(p(t('a')), { type: 'paragraph' }, { type: 'paragraph' }, p(t('b')))
    kept({
      type: 'bulletList',
      content: [
        { type: 'listItem', content: [{ type: 'paragraph' }] },
        { type: 'listItem', content: [p(t('b'))] },
      ],
    })
    expect(writeMarkdown(doc(p(t('a')), { type: 'paragraph' }))).toBe('a\n')
    expect(writeMarkdown(doc({ type: 'paragraph' }))).toBe('')
  })

  it('keeps lists that follow each other apart', () => {
    const item = (type: string, text: string, attrs?: object): Json => ({
      type,
      attrs,
      content: [p(t(text))],
    })
    kept(
      { type: 'bulletList', content: [item('listItem', 'a')] },
      { type: 'taskList', content: [item('taskItem', 'b', { checked: true })] },
      { type: 'bulletList', content: [item('listItem', 'c')] },
      { type: 'bulletList', content: [item('listItem', 'd')] },
      {
        type: 'orderedList',
        attrs: { start: 9 },
        content: [item('listItem', 'e'), item('listItem', 'f')],
      },
      { type: 'orderedList', content: [item('listItem', 'g')] },
    )
  })

  it('splits a list that is only partly things to do', () => {
    expect(again('- [ ] a\n- b\n- [X] c\n')).toBe('- [ ] a\n\n* b\n\n- [x] c\n')
  })

  it('keeps pictures, videos and PDFs, wherever they are', () => {
    const media = (src: string, name: string): Json => ({
      type: 'noteMedia',
      attrs: { src, name, adding: null },
    })
    kept(media('../files/a.pdf', 'A (final) [1].pdf'), media('../files/b.mp4', 'b_c.mp4'))
    kept({
      type: 'bulletList',
      content: [{ type: 'listItem', content: [p(t('a')), media('../files/a.png', '')] }],
    })
    expect(again('before ![x](../files/a.png) after')).toBe(
      'before\n\n![x](../files/a.png)\n\nafter\n',
    )
    // Not finished, so not part of the page.
    expect(
      writeMarkdown(doc(p(t('a')), { type: 'noteMedia', attrs: { adding: '1' } }, p(t('b')))),
    ).toBe('a\n\nb\n')
  })

  it('names linked pages as they are called now', () => {
    const page = doc(p(t('See '), { type: 'pageLink', attrs: { id: "it's (1)", label: 'Old' } }))
    const text = writeMarkdown(page, { title: () => 'New *name*' })
    expect(text).toBe('See [New \\*name\\*](it%27s%20%281%29.md)\n')
    expect(readMarkdown(text).content?.[0]?.content?.[1]?.attrs).toEqual({
      id: "it's (1)",
      label: 'New *name*',
    })
  })

  it('reads tables as tables and writes them for other apps', () => {
    const table = 'Text\n\n| a | b |\n| --- | :-: |\n| *1* | 2 |\n\nMore\n'
    expect(again(table)).toBe(table)
    expect(readMarkdown(table).content?.map(({ type }) => type)).toEqual([
      'paragraph',
      'table',
      'paragraph',
    ])
    // Written by hand, with and without the outer lines.
    expect(again('a | b\n:-- | --:\n1 |\n')).toBe('| a | b |\n| :-- | --: |\n| 1 |  |\n')
    expect(again('|a|\n|-|\n')).toBe('| a |\n| --- |\n')
  })

  const cells = (type: string, ...content: Json[][]): Json => ({
    type: 'tableRow',
    content: content.map((inside) => ({
      type,
      attrs: { align: null, colspan: 1, rowspan: 1, colwidth: null },
      content: [p(...inside)],
    })),
  })
  const table = (...rows: Json[][][]): Json => ({
    type: 'table',
    content: rows.map((row, at) => cells(at ? 'tableCell' : 'tableHeader', ...row)),
  })

  it('keeps whatever is written in a cell', () => {
    const br: Json = { type: 'hardBreak' }
    const awkward = [
      'a | b',
      '|',
      '\\|',
      'C:\\',
      '- 1',
      '# x',
      '<br>',
      '[ ] x',
      '---',
      '  spaces',
      '*a* `b` ~~c~~',
      '&nbsp; &amp;',
    ]
    for (const text of awkward) {
      const made = table([[t(text)], [t('b')]], [[], [t('x'), br, t(text)]])
      kept(made)
      kept({ type: 'blockquote', content: [made] })
      kept({
        type: 'bulletList',
        content: [{ type: 'listItem', content: [p(t('a')), made] }],
      })
    }
    for (const text of ['a|b', 'a\\|b', '`|', '|'])
      kept(table([[t(text, 'code')], [t('b', 'bold')]]))
    kept(
      table([
        [{ type: 'pageLink', attrs: { id: 'a', label: 'A | B' } }],
        [{ type: 'itemLink', attrs: { href: 'inlark:zephyr/SHOP-T1', label: 'SHOP-T1 <br>' } }],
      ]),
    )
    expect(kept(table([[t('a')]], [[t('x | y'), br, t('z')]]))).toBe(
      '| a |\n| --- |\n| x \\| y<br>z |\n',
    )
  })

  it('writes several paragraphs in a cell as lines', () => {
    const made = table([[t('a')]], [[t('b')]])
    made.content![1]!.content![0]!.content!.push(p(t('c')))
    expect(writeMarkdown(doc(made))).toBe('| a |\n| --- |\n| b<br>c |\n')
  })

  it('leaves a table with more than the editor can show as it was written', () => {
    for (const text of [
      '| a | b |\n| --- | --- |\n| 1 | ![x](../files/a.png) |\n',
      '| a  |  b |\n|----|:--:|\n| 1 | 2 | and a third |\n',
    ]) {
      expect(again(text)).toBe(text)
      expect(readMarkdown(text).content?.[0]?.type).toBe('codeBlock')
    }
    // A line that only has escaped or trailing marks isn't one with too many cells.
    expect(readMarkdown('| a |\n| - |\n| 1 \\| 2 |\n').content?.[0]?.type).toBe('table')
  })

  it('never loses a word of random tables', () => {
    let seed = 11
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const parts = [
      'w',
      ' ',
      '|',
      '\\',
      '\\|',
      '`',
      '*',
      '<br>',
      '[x](y.md)',
      '~~',
      '&',
      '<',
      '\n| ',
    ]
    for (let i = 0; i < 1500; i++) {
      const rows = Array.from({ length: 1 + next(16) }, () => parts[next(parts.length)]).join('')
      const text = `| h | i |\n| --- | :-: |\n| ${rows} |\n`
      const once = again(text)
      const words = (value: string) => value.replace(/[^w]/g, '').length
      expect(words(once), JSON.stringify(text)).toBe(words(text))
      expect(again(again(once)), JSON.stringify(text)).toBe(again(once))
    }
  })

  it('keeps line breaks written as HTML as text outside tables', () => {
    expect(readMarkdown('a<br>b').content?.[0]?.content).toEqual([{ type: 'text', text: 'a<br>b' }])
    kept(p(t('a<br>b')))
  })

  it('keeps formatting that overlaps or touches spaces and code', () => {
    kept(p(t('a '), t('b', 'bold'), t('c', 'bold', 'italic'), t(' '), t('d', 'italic'), t(' e')))
    kept(p(t('x '), t('`', 'code'), t(' y '), t('a``b', 'code'), t(' '), t('`a` b', 'code')))
    kept(
      p({
        type: 'text',
        text: 'a (b)',
        marks: [{ type: 'link', attrs: { ...link, href: 'https://example.com/x_(y)?a=1&b=2' } }],
      }),
    )
    expect(again('<https://example.com/a_b*c>')).toBe('<https://example.com/a_b*c>\n')
  })

  it('never fails or drifts on random text', () => {
    let seed = 7
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const parts = ['a', ' ', '\n', '\n\n', '*', '**', '_', '`', '```', '- ', '1. ', '> ', '# ']
    parts.push('[x](y.md)', '![i](../files/a.png)', '[ ] ', '|', '---', '<b>', '&nbsp;', '\\', '~~')
    for (let i = 0; i < 1500; i++) {
      const text = Array.from({ length: 1 + next(14) }, () => parts[next(parts.length)]).join('')
      const once = again(text)
      const words = (value: string) => value.replace(/[^a]/g, '').length
      expect(words(once), JSON.stringify(text)).toBe(words(text))
      expect(again(again(once)), JSON.stringify(text)).toBe(again(once))
    }
  })
})
const link = {
  target: '_blank',
  rel: 'noopener noreferrer nofollow',
  class: null,
  title: null,
}
