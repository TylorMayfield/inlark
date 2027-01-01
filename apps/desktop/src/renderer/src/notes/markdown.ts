import { getSchema, type JSONContent } from '@tiptap/react'
import MarkdownIt from 'markdown-it'
import {
  MarkdownParser,
  MarkdownSerializer,
  type MarkdownSerializerState,
} from 'prosemirror-markdown'
import { noteExtensions } from './extensions'
import { linkedItem } from './links'
import { linkedPage, pageHref } from './model'
import { alignmentOf } from './tables'

type Token = ReturnType<InstanceType<typeof MarkdownIt>['parse']>[number]
type Doc = Parameters<MarkdownSerializer['serialize']>[0]

/** Keeps a line that would otherwise disappear. */
const empty = '&nbsp;'
const blank = '\u00a0'
/** Tables the editor can't show are kept exactly as they were written, as text in columns. */
const tableLanguage = 'table'
export const isTable = (language: unknown, text: string) =>
  language === tableLanguage && /^.*\|.*\n[\s|:-]+$/m.test(text)

const reader = new MarkdownIt({ html: false, linkify: false })
/** The only way to start a new line in a table. Anywhere else it is text. */
const cellBreak = /^<br\s*\/?>/i
reader.inline.ruler.before('entity', 'cell_break', (state, silent) => {
  const found = cellBreak.exec(state.src.slice(state.pos, state.pos + 12))
  if (!found) return false
  if (!silent) state.push('cell_break', 'br', 0).content = found[0]
  state.pos += found[0].length
  return true
})
const token = (like: Token, type: string, tag: string, nesting: -1 | 0 | 1) => {
  const made = new (like.constructor as new (type: string, tag: string, nesting: number) => Token)(
    type,
    tag,
    nesting,
  )
  made.level = like.level
  return made
}
const textOf = (tokens: readonly Token[]): string =>
  tokens
    .map((item) =>
      item.type === 'softbreak' || item.type === 'hardbreak'
        ? ' '
        : item.children
          ? textOf(item.children)
          : item.content,
    )
    .join('')

/** Turns links to pages, contacts, tickets, tests and emails into one piece, whatever is written inside them. */
function pageLinks(children: Token[]) {
  const result: Token[] = []
  for (let i = 0; i < children.length; i++) {
    const item = children[i]!
    const href = item.type === 'link_open' ? String(item.attrGet('href') ?? '') : ''
    const id = linkedPage(href)
    if (id === undefined && !linkedItem(href)) {
      result.push(item)
      continue
    }
    const end = children.findIndex((other, at) => at > i && other.type === 'link_close')
    const link = token(item, id === undefined ? 'item_link' : 'page_link', '', 0)
    link.meta = {
      ...(id === undefined ? { href } : { id }),
      label: textOf(children.slice(i + 1, end)),
    }
    result.push(link)
    i = end
  }
  return result
}

const breaks = new Set(['softbreak', 'hardbreak'])
/** Pictures stand on their own line here, so text around one becomes paragraphs around it. */
function separatePictures(open: Token, inline: Token, close: Token): Token[] {
  const children = inline.children!
  const withText = (part: Token[]) => {
    const own = Object.assign(token(inline, 'inline', '', 0), { children: part })
    return [open, own, close]
  }
  if (!children.some((item) => item.type === 'image')) return withText(children)
  const heading = open.type === 'heading_open'
  const result: Token[] = []
  const pictures: Token[] = []
  let part: Token[] = []
  const flush = () => {
    while (part.length && breaks.has(part[0]!.type)) part.shift()
    while (part.length && breaks.has(part.at(-1)!.type)) part.pop()
    if (part[0]?.type === 'text') part[0].content = part[0].content.trimStart()
    if (part.at(-1)?.type === 'text') part.at(-1)!.content = part.at(-1)!.content.trimEnd()
    if (textOf(part).trim() || part.some((item) => /^(page|item)_link$/.test(item.type)))
      result.push(...withText(part))
    part = []
  }
  for (const item of children) {
    if (item.type !== 'image') part.push(item)
    else if (heading) pictures.push(item)
    else {
      flush()
      result.push(item)
    }
  }
  flush()
  return [...result, ...pictures]
}

const box = /^\[([ xX])\](?:\s+|$)/
/** Lists written with boxes, `- [ ] like this`, become lists of things to do. */
function taskLists(tokens: Token[]) {
  const checked = (at: number) => {
    const text = tokens[at + 2]?.type === 'inline' ? tokens[at + 2]! : undefined
    const first = text?.children?.[0]
    // The line as it was written, where a box that is only text has backslashes.
    const found = first?.type === 'text' ? box.exec(text!.content) : null
    return found && { first: first!, found }
  }
  const result: Token[] = []
  const lists: { bullet: boolean; task: boolean | undefined; open: Token }[] = []
  for (let i = 0; i < tokens.length; i++) {
    const item = tokens[i]!
    const list = lists.at(-1)
    if (item.type === 'bullet_list_open' || item.type === 'ordered_list_open') {
      lists.push({ bullet: item.type === 'bullet_list_open', task: undefined, open: item })
      result.push(item)
    } else if (item.type === 'bullet_list_close' || item.type === 'ordered_list_close') {
      lists.pop()
      if (list?.task) item.type = 'task_list_close'
      result.push(item)
    } else if (item.type === 'list_item_open' && list?.bullet) {
      const state = checked(i)
      if (list.task === undefined) {
        if (state) list.open.type = 'task_list_open'
      } else if (list.task !== !!state) {
        result.push(token(list.open, list.task ? 'task_list_close' : 'bullet_list_close', 'ul', -1))
        result.push(token(list.open, state ? 'task_list_open' : 'bullet_list_open', 'ul', 1))
      }
      list.task = !!state
      if (state) {
        item.type = 'task_item_open'
        item.meta = { checked: state.found[1] !== ' ' }
        state.first.content = state.first.content.slice(state.found[0].length)
      }
      result.push(item)
    } else if (item.type === 'list_item_close' && list?.task) {
      item.type = 'task_item_close'
      result.push(item)
    } else result.push(item)
  }
  return result
}

/** How many cells a line has, split where the reader splits it. */
function cellsIn(line: string) {
  const cells = line.trim().split(/(?<!\\)\|/)
  if (!cells[0]) cells.shift()
  if (!cells.at(-1)) cells.pop()
  return cells.length
}

/** What a table becomes in the editor, or undefined when that would lose some of it. */
function editable(tokens: Token[], lines: string[]) {
  const columns = tokens.filter((item) => item.type === 'th_open').length
  const result: Token[] = []
  for (const item of tokens) {
    if (/^t(head|body)_/.test(item.type)) continue
    if (item.type === 'tr_open' && item.map) {
      // Cells past the last column aren't shown by anything that reads Markdown.
      if (cellsIn(lines[item.map[0]]!.replace(/^[\s>]+/, '')) > columns) return undefined
    }
    if (item.type !== 'inline') {
      result.push(item)
      continue
    }
    if (item.children?.some((child) => child.type === 'image')) return undefined
    for (const child of item.children ?? [])
      if (child.type === 'cell_break') child.type = 'hardbreak'
    result.push(
      token(item, 'paragraph_open', 'p', 1),
      item,
      token(item, 'paragraph_close', 'p', -1),
    )
  }
  return result
}

function tables(tokens: Token[], source: string) {
  const lines = source.split('\n')
  const result: Token[] = []
  for (let i = 0; i < tokens.length; i++) {
    const item = tokens[i]!
    if (item.type !== 'table_open') {
      for (const child of item.children ?? []) if (child.type === 'cell_break') child.type = 'text'
      result.push(item)
      continue
    }
    const end = tokens.findIndex((other, at) => at > i && other.type === 'table_close')
    const shown = editable(tokens.slice(i, end + 1), lines)
    if (shown) {
      result.push(...shown)
      i = end
      continue
    }
    const kept = token(item, 'fence', 'code', 0)
    kept.info = tableLanguage
    const [from, to] = item.map ?? [0, 0]
    // Inside a quote or list the lines also carry its marks, which aren't part of the table.
    kept.content = lines
      .slice(from, to)
      .map((line) => line.replace(/^[\s>]+/, ''))
      .join('\n')
    result.push(kept)
    i = end
  }
  return result
}

const tokenizer = {
  parse(text: string, env: Record<string, unknown>) {
    const source = text.replace(/\r\n?/g, '\n')
    const flat = tables(reader.parse(source, env), source)
    const listed = taskLists(flat)
    const result: Token[] = []
    for (let i = 0; i < listed.length; i++) {
      const item = listed[i]!
      const inline = listed[i + 1]
      if (/^(paragraph|heading)_open$/.test(item.type) && inline?.type === 'inline') {
        inline.children = pageLinks(inline.children ?? [])
        if (textOf(inline.children) === blank) inline.children = []
        result.push(...separatePictures(item, inline, listed[i + 2]!))
        i += 2
      } else result.push(item)
    }
    return result
  },
}

const alignment = (item: Token) => ({
  align: alignmentOf(/text-align:\s*(\w+)/.exec(String(item.attrGet('style')))?.[1]),
})

const parser = new MarkdownParser(
  getSchema(noteExtensions()),
  // Only its parse function is used.
  tokenizer as unknown as ConstructorParameters<typeof MarkdownParser>[1],
  {
    blockquote: { block: 'blockquote' },
    paragraph: { block: 'paragraph' },
    list_item: { block: 'listItem' },
    bullet_list: { block: 'bulletList' },
    ordered_list: {
      block: 'orderedList',
      getAttrs: (item) => ({ start: Number(item.attrGet('start') ?? 1) }),
    },
    task_list: { block: 'taskList' },
    task_item: {
      block: 'taskItem',
      getAttrs: (item) => ({ checked: !!item.meta?.checked }),
    },
    heading: { block: 'heading', getAttrs: (item) => ({ level: Number(item.tag.slice(1)) }) },
    code_block: { block: 'codeBlock', noCloseToken: true },
    fence: {
      block: 'codeBlock',
      getAttrs: (item) => ({ language: item.info.trim() || null }),
      noCloseToken: true,
    },
    table: { block: 'table' },
    tr: { block: 'tableRow' },
    th: { block: 'tableHeader', getAttrs: alignment },
    td: { block: 'tableCell', getAttrs: alignment },
    hr: { node: 'horizontalRule' },
    image: {
      node: 'noteMedia',
      getAttrs: (item) => ({
        src: item.attrGet('src') ?? '',
        name: textOf(item.children ?? []),
      }),
    },
    page_link: { node: 'pageLink', getAttrs: (item) => item.meta },
    item_link: { node: 'itemLink', getAttrs: (item) => item.meta },
    softbreak: { node: 'hardBreak' },
    hardbreak: { node: 'hardBreak' },
    em: { mark: 'italic' },
    strong: { mark: 'bold' },
    s: { mark: 'strike' },
    link: { mark: 'link', getAttrs: (item) => ({ href: item.attrGet('href') }) },
    code_inline: { mark: 'code', noCloseToken: true },
  },
)

const address = (href: string) =>
  href.replace(/[\s<>]/g, encodeURIComponent).replace(/[()\\"]/g, '\\$&')

/** Spaces that would be left out at the start of a line. */
const keepSpaces = (text: string) =>
  text.replace(/^\s+/, (spaces) => spaces.replace(/ /g, '&#32;').replace(/\t/g, '&#9;'))

const columnMarks: Record<string, string> = {
  null: '---',
  left: ':--',
  center: ':-:',
  right: '--:',
}

/** Marks that only mean something at the start of a line. */
const escapeStart = (text: string) =>
  keepSpaces(
    text
      .replace(/^[=|]/, '\\$&')
      .replace(/^(\d+)\)(?=\s|$)/, '$1\\)')
      .replace(/^(\d+)\.$/, '$1\\.')
      .replace(/^\+$/, '\\+'),
  )

const lists = new Set(['bulletList', 'taskList'])
/** Two lists in a row are only two lists when they are marked differently. */
function second(parent: Doc, index: number, alike: (name: string) => boolean) {
  let before = 0
  while (index - before > 0 && alike(parent.child(index - before - 1).type.name)) before++
  return before % 2 === 1
}
const isEmpty = (node: Doc) => node.type.name === 'paragraph' && !node.childCount

/** Whether only breaks are left from here. */
const endsAt = (parent: Doc, index: number) => {
  for (let at = index; at < parent.childCount; at++)
    if (parent.child(at).type.name !== 'hardBreak') return false
  return true
}

type Options = {
  /** What a page is called now. */
  title: (id: string) => string | undefined
}
const renderBullets = (
  state: MarkdownSerializerState,
  node: Doc,
  parent: Doc,
  index: number,
  mark: (item: Doc) => string,
) => {
  const bullet = second(parent, index, (name) => lists.has(name)) ? '*' : '-'
  state.renderList(node, '  ', (at) => `${bullet} ${mark(node.child(at))}`)
}
const plainMark = (text: string) => ({
  open: text,
  close: text,
  mixable: true,
  expelEnclosingWhitespace: true,
})
const isAddress = (text: string | undefined, href: string) =>
  text === href && /^[a-z][a-z0-9+.-]*:[^\s<>\\]*$/i.test(href)

const createSerializer = ({ title }: Options) => {
  /** Inside a link that shows its own address, which is written as it is. */
  let plainLink = false
  /** In a table every cell is on one line. */
  let inCell = false
  const cellText = (cell: Doc): string => {
    const lines: string[] = []
    inCell = true
    cell.forEach((line) => {
      const alone = cell.type.schema.topNodeType.create(null, line)
      lines.push(serializer.serialize(alone).trim())
    })
    inCell = false
    return lines.join('<br>').replace(/\|/g, '\\|')
  }
  const serializer: MarkdownSerializer = new MarkdownSerializer(
    {
      paragraph(state, node) {
        if (node.childCount) state.renderInline(node)
        else if (!inCell) state.write(empty)
        state.closeBlock(node)
      },
      heading(state, node) {
        state.write('#'.repeat(node.attrs.level) + ' ')
        state.renderInline(node, false)
        state.closeBlock(node)
      },
      blockquote(state, node) {
        state.wrapBlock('> ', null, node, () => state.renderContent(node))
      },
      codeBlock(state, node) {
        const text = node.textContent
        const table = isTable(node.attrs.language, text)
        const longest = Math.max(2, ...(text.match(/`{3,}/g) ?? []).map((ticks) => ticks.length))
        const fence = '`'.repeat(longest + 1)
        if (!table) state.write(`${fence}${node.attrs.language ?? ''}\n`)
        state.text(text, false)
        if (!table) {
          state.write('\n')
          state.write(fence)
        }
        state.closeBlock(node)
      },
      table(state, node) {
        const row = (cells: string[]) => `| ${cells.join(' | ')} |`
        node.forEach((cells, _at, index) => {
          const texts: string[] = []
          cells.forEach((cell) => void texts.push(cellText(cell)))
          if (index) state.ensureNewLine()
          state.write(row(texts))
          if (index) return
          const marks: string[] = []
          cells.forEach((cell) => void marks.push(columnMarks[String(cell.attrs.align)]!))
          state.ensureNewLine()
          state.write(row(marks))
        })
        state.closeBlock(node)
      },
      horizontalRule(state, node) {
        state.write('---')
        state.closeBlock(node)
      },
      bulletList(state, node, parent, index) {
        renderBullets(state, node, parent, index, () => '')
      },
      taskList(state, node, parent, index) {
        renderBullets(state, node, parent, index, (item) => (item.attrs.checked ? '[x] ' : '[ ] '))
      },
      orderedList(state, node, parent, index) {
        const start = Number(node.attrs.start ?? 1)
        const mark = second(parent, index, (name) => name === 'orderedList') ? ')' : '.'
        const width = String(start + node.childCount - 1).length
        state.renderList(node, ' '.repeat(width + 2), (at) =>
          `${start + at}${mark}`.padEnd(width + 2),
        )
      },
      listItem(state, node) {
        state.renderContent(node)
      },
      taskItem(state, node) {
        state.renderContent(node)
      },
      noteMedia(state, node) {
        // A file that is still being added isn't part of the page yet.
        if (!node.attrs.src) return
        const name = String(node.attrs.name).replace(/\s+/g, ' ')
        state.write(`![${state.esc(name)}](${address(String(node.attrs.src))})`)
        state.closeBlock(node)
      },
      pageLink(state, node) {
        const name = (title(node.attrs.id) ?? String(node.attrs.label)).replace(/\s+/g, ' ')
        state.write(`[${state.esc(name)}](${pageHref(String(node.attrs.id))})`)
      },
      itemLink(state, node) {
        const name = String(node.attrs.label).replace(/\s+/g, ' ')
        state.write(`[${state.esc(name)}](${address(String(node.attrs.href))})`)
      },
      hardBreak(state, _node, parent, index) {
        if (parent.type.name === 'heading') state.write(' ')
        // Breaks at the end show nothing, and Markdown has no way to write them.
        else if (!endsAt(parent, index)) state.write(inCell ? '<br>' : '\\\n')
      },
      text(state, node, parent, index) {
        const text = node.text ?? ''
        if (plainLink) {
          state.text(text, false)
          return
        }
        const starts =
          parent.type.name !== 'heading' &&
          (index === 0 || parent.child(index - 1).type.name === 'hardBreak')
        let safe = state.esc(text, starts && !inCell)
        if (starts) safe = inCell ? keepSpaces(safe) : escapeStart(safe)
        // Marks at the end of a heading would count as its decoration.
        if (parent.type.name === 'heading' && index === parent.childCount - 1)
          safe = safe.replace(/(#+\s*)$/, '\\$1')
        state.text(safe, false)
      },
    },
    {
      bold: plainMark('**'),
      italic: plainMark('*'),
      strike: plainMark('~~'),
      link: {
        open(_state, mark, parent, index) {
          const next = index + 1 < parent.childCount ? parent.child(index + 1) : undefined
          const node = parent.child(index)
          plainLink =
            isAddress(node.text, mark.attrs.href) &&
            node.marks.length === 1 &&
            !(next && mark.isInSet(next.marks))
          return plainLink ? '<' : '['
        },
        close(_state, mark) {
          const plain = plainLink
          plainLink = false
          return plain ? '>' : `](${address(String(mark.attrs.href ?? ''))})`
        },
        mixable: true,
      },
      code: {
        open: (_state, _mark, parent, index) => ticks(parent.child(index).text ?? '', false),
        close: (_state, _mark, parent, index) => ticks(parent.child(index - 1).text ?? '', true),
        escape: false,
      },
    },
    {
      hardBreakNodeName: 'hardBreak',
      escapeExtraCharacters: /[<&](?=[#/a-z])/gi,
    },
  )
  return serializer
}

function ticks(text: string, end: boolean) {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  const fence = '`'.repeat(longest === 1 ? 2 : longest === 0 ? 1 : longest + 1)
  const space = /^`|`$|^ .*\S.* $/.test(text) ? ' ' : ''
  return end ? space + fence : fence + space
}

/** What the editor shows for a page's text. */
export function readMarkdown(body: string): JSONContent {
  return parser.parse(body).toJSON() as JSONContent
}

/** The text a page is saved as. */
export function writeMarkdown(doc: Doc, options: Options = { title: () => undefined }) {
  let end = doc.childCount
  // The editor always keeps an empty line at the end to write on.
  while (end > 0 && isEmpty(doc.child(end - 1))) end--
  if (!end) return ''
  const kept = doc.cut(0, sizeOf(doc, end))
  return createSerializer(options).serialize(kept, { tightLists: true }).trimEnd() + '\n'
}
const sizeOf = (doc: Doc, children: number) => {
  let size = 0
  for (let i = 0; i < children; i++) size += doc.child(i).nodeSize
  return size
}

export const noteSchema = parser.schema
