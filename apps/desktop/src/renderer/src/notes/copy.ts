import type { JSONContent } from '@tiptap/react'
import MarkdownIt from 'markdown-it'
import { isTable, noteSchema, writeMarkdown } from './markdown'

type Doc = Parameters<typeof writeMarkdown>[0]
export type CopiedNote = {
  html: string
  text: string
  /** Pictures, videos and PDFs, which stay behind. */
  files: number
}

/** Addresses that lead somewhere outside this app. */
const opensAnywhere = (href: unknown) => /^(https?:|mailto:)/i.test(String(href))
const boxes = { done: '☑ ', open: '☐ ' }

/**
 * A page for pasting into other apps: Markdown, and HTML that says what each part is but not how it
 * looks. A colour that is readable here can be invisible on the page it is pasted into.
 */
export function copyNote(doc: Doc, title: (id: string) => string | undefined): CopiedNote {
  let files = 0
  /** Leaves out what only means something in here. */
  const portable = (node: JSONContent): JSONContent[] => {
    const attrs = node.attrs ?? {}
    const marks = node.marks?.filter(
      (mark) => mark.type !== 'link' || opensAnywhere(mark.attrs?.href),
    )
    const words = (text: string, more: NonNullable<typeof marks> = []) =>
      text ? [{ type: 'text', text, marks: [...(marks ?? []), ...more] }] : []
    switch (node.type) {
      case 'noteMedia':
        files++
        return []
      case 'pageLink':
        return words(title(attrs.id) ?? String(attrs.label))
      case 'itemLink':
        return words(
          String(attrs.label || attrs.href),
          opensAnywhere(attrs.href) ? [{ type: 'link', attrs: { href: attrs.href } }] : [],
        )
    }
    const content = node.content?.flatMap(portable)
    if (node.type === 'blockquote' && !content?.length) return []
    return [{ ...node, ...(marks ? { marks } : {}), ...(content ? { content } : {}) }]
  }
  const content = ((doc.toJSON() as JSONContent).content ?? [])
    .flatMap(portable)
    // Empty lines only add space, which the other app has its own way of doing.
    .filter((node) => node.type !== 'paragraph' || node.content?.length)
  return {
    html: content.map(html).join(''),
    text: content.length ? writeMarkdown(noteSchema.nodeFromJSON({ type: 'doc', content })) : '',
    files,
  }
}

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** From the outside in. */
const markTags = [
  ['bold', 'strong'],
  ['italic', 'em'],
  ['strike', 's'],
  ['code', 'code'],
] as const

function textHtml(node: JSONContent) {
  const marks = node.marks ?? []
  const tags = markTags.filter(([type]) => marks.some((mark) => mark.type === type))
  const inner = tags.reduceRight((text, [, tag]) => `<${tag}>${text}</${tag}>`, escape(node.text!))
  const link = marks.find((mark) => mark.type === 'link')
  return link ? `<a href="${escape(String(link.attrs?.href))}">${inner}</a>` : inner
}

function html(node: JSONContent): string {
  const inside = () => (node.content ?? []).map(html).join('')
  switch (node.type) {
    case 'text':
      return textHtml(node)
    case 'hardBreak':
      return '<br>'
    case 'horizontalRule':
      return '<hr>'
    case 'heading':
      return `<h${node.attrs!.level}>${inside()}</h${node.attrs!.level}>`
    case 'blockquote':
      return `<blockquote>${inside()}</blockquote>`
    case 'codeBlock': {
      const text = (node.content ?? []).map((part) => part.text).join('')
      return isTable(node.attrs?.language, text)
        ? tableHtml(text)
        : `<pre><code>${escape(text)}</code></pre>`
    }
    case 'table': {
      const [head, ...rows] = node.content ?? []
      const body = rows.map(html).join('')
      return `<table><thead>${html(head!)}</thead>${body && `<tbody>${body}</tbody>`}</table>`
    }
    case 'tableRow':
      return `<tr>${inside()}</tr>`
    case 'tableHeader':
    case 'tableCell': {
      const tag = node.type === 'tableHeader' ? 'th' : 'td'
      const lines = (node.content ?? []).map((line) => (line.content ?? []).map(html).join(''))
      return `<${tag}>${lines.join('<br>')}</${tag}>`
    }
    case 'bulletList':
    case 'taskList':
      return `<ul>${inside()}</ul>`
    case 'orderedList': {
      const start = Number(node.attrs?.start ?? 1)
      return `<ol${start === 1 ? '' : ` start="${start}"`}>${inside()}</ol>`
    }
    case 'listItem':
      return `<li>${inside()}</li>`
    case 'taskItem': {
      // Few apps take a checkbox from elsewhere, but all of them take its picture.
      const box = node.attrs?.checked ? boxes.done : boxes.open
      return `<li>${inside().replace(/^<p>/, `<p>${box}`)}</li>`
    }
    default:
      return `<p>${inside()}</p>`
  }
}

const tables = new MarkdownIt({ html: false, linkify: false })
/** Column alignment would be written as a style. */
for (const cell of ['th_open', 'td_open'])
  tables.renderer.rules[cell] = (tokens, at) => `<${tokens[at]!.tag}>`
tables.renderer.rules.image = (tokens, at) => escape(tokens[at]!.content)
/** Links open and close in pairs, and never inside each other. */
tables.renderer.rules.link_open = (tokens, at) => {
  const href = tokens[at]!.attrGet('href')
  return opensAnywhere(href) ? `<a href="${escape(String(href))}">` : ''
}
tables.renderer.rules.link_close = (tokens, at) => {
  const open = tokens
    .slice(0, at)
    .reverse()
    .find((token) => token.type === 'link_open')
  return opensAnywhere(open?.attrGet('href')) ? '</a>' : ''
}
const tableHtml = (text: string) => tables.render(text).replace(/\n/g, '')
