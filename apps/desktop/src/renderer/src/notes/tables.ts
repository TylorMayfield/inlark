import { Node, type Editor, type JSONContent } from '@tiptap/react'
import { closeHistory } from '@tiptap/pm/history'
import type { Node as Doc, ResolvedPos } from '@tiptap/pm/model'
import { Fragment, Slice } from '@tiptap/pm/model'
import { Plugin, TextSelection, type Command, type Transaction } from '@tiptap/pm/state'
import {
  addColumn,
  addColumnAfter,
  addColumnBefore,
  addRow,
  addRowAfter,
  addRowBefore,
  CellSelection,
  deleteColumn,
  deleteRow,
  deleteTable,
  isInTable,
  selectedRect,
  tableEditing,
  type TableRect,
} from '@tiptap/pm/tables'

export type Alignment = 'left' | 'center' | 'right'
const alignments = new Set<unknown>(['left', 'center', 'right'])
export const alignmentOf = (value: unknown) => (alignments.has(value) ? (value as Alignment) : null)

/** The table around a place in a page, if it is in one. */
function around(at: ResolvedPos) {
  for (let depth = at.depth; depth > 0; depth--)
    if (at.node(depth).type.name === 'table')
      return { node: at.node(depth), start: at.before(depth), end: at.after(depth) }
  return undefined
}
export const inTable = (editor: Editor) => isInTable(editor.state)

/** Pictures and other blocks don't fit in a cell, so they go below its table. */
export function outsideTable(doc: Doc, at: number) {
  return around(doc.resolve(Math.min(at, doc.content.size)))?.end ?? at
}

/** Whether the cursor is at the very top of a page, where the title is next. */
export function atTop(at: ResolvedPos) {
  for (let depth = 0; depth < at.depth; depth++)
    if (at.node(depth).type.name !== 'tableRow' && at.index(depth) > 0) return false
  return true
}

/** Markdown has one header row, always the first, and one alignment for each column. */
function tidy(doc: Doc, tr: Transaction) {
  doc.descendants((table, start) => {
    if (table.type.name !== 'table') return !table.isTextblock
    const { tableHeader, tableCell } = doc.type.schema.nodes
    const columns: (Alignment | null)[] = []
    table.forEach((row) =>
      row.forEach((cell, _at, column) => {
        columns[column] ??= alignmentOf(cell.attrs.align)
      }),
    )
    table.forEach((row, rowAt, index) =>
      row.forEach((cell, cellAt, column) => {
        const type = index ? tableCell! : tableHeader!
        const align = columns[column] ?? null
        if (cell.type !== type || cell.attrs.align !== align)
          tr.setNodeMarkup(start + 1 + rowAt + 1 + cellAt, type, { ...cell.attrs, align })
      }),
    )
    return false
  })
  return tr
}

/** Anything pasted in a cell becomes lines of text. Cells are placed as cells. */
function fitInCell(slice: Slice): Slice {
  const roles = new Set<unknown>(['table', 'row', 'cell', 'header_cell'])
  let inner = slice.content
  while (inner.childCount === 1 && !inner.firstChild!.isTextblock && !isRole(inner.firstChild!))
    inner = inner.firstChild!.content
  if (inner.childCount === 1 && isRole(inner.firstChild!)) return slice
  if (inner.childCount && inner.firstChild!.isInline) return slice
  const lines: Doc[] = []
  slice.content.descendants((node) => {
    if (!node.isTextblock) return true
    const { paragraph } = node.type.schema.nodes
    const content = node.type.spec.code
      ? node.textContent
          .split('\n')
          .map((line) => (line ? Fragment.from(node.type.schema.text(line)) : Fragment.empty))
      : [node.content]
    for (const line of content) lines.push(paragraph!.create(null, line))
    return false
  })
  return lines.length ? new Slice(Fragment.from(lines), 1, 1) : Slice.empty

  function isRole(node: Doc) {
    return roles.has(node.type.spec.tableRole)
  }
}

const run = (editor: Editor, command: Command) => {
  // Each change is undone on its own, apart from what was typed just before.
  const done = command(editor.state, (tr) => editor.view.dispatch(closeHistory(tr)))
  editor.view.focus()
  // A wide table scrolls sideways, and the cursor alone would only bring in the edge of its cell.
  const at = editor.view.domAtPos(editor.state.selection.head).node
  const cell = (at instanceof Element ? at : at.parentElement)?.closest('th, td')
  cell?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  return done
}

/** Puts the cursor at the end of a cell's text. */
function goTo(tr: Transaction, tableStart: number, row: number, column: number) {
  const table = tr.doc.nodeAt(tableStart - 1)!
  let at = tableStart
  for (let index = 0; index < row; index++) at += table.child(index).nodeSize
  at++
  const cells = table.child(row)
  for (let index = 0; index <= column; index++) at += cells.child(index).nodeSize
  return tr.setSelection(TextSelection.near(tr.doc.resolve(at - 1), -1)).scrollIntoView()
}

/** To the next or previous cell. Going on from the last one starts a new row. */
function step(editor: Editor, direction: 1 | -1) {
  if (!inTable(editor)) return false
  return run(editor, (state, dispatch) => {
    const { map, tableStart, top, left, bottom, right, table } = selectedRect(state)
    const from = direction > 0 ? (bottom - 1) * map.width + right - 1 : top * map.width + left
    const next = from + direction
    if (next < 0) return true
    const row = Math.floor(next / map.width)
    const tr = state.tr
    if (row === map.height)
      addRow(tr, { map, tableStart, top, left, bottom, right, table }, map.height)
    dispatch?.(goTo(tr, tableStart, row, next % map.width))
    return true
  })
}

/** To the cell below, and from the last row on to the text after the table. */
function down(editor: Editor) {
  if (!inTable(editor)) return false
  return run(editor, (state, dispatch) => {
    const { map, tableStart, bottom, left, table } = selectedRect(state)
    const tr = state.tr
    if (bottom < map.height) goTo(tr, tableStart, bottom, left)
    else {
      const after = tableStart - 1 + table.nodeSize
      if (!tr.doc.resolve(after).nodeAfter?.isTextblock)
        tr.insert(after, state.schema.nodes.paragraph!.create())
      tr.setSelection(TextSelection.create(tr.doc, after + 1)).scrollIntoView()
    }
    dispatch?.(tr)
    return true
  })
}

const whole = (rect: TableRect, part: 'row' | 'column') =>
  part === 'row'
    ? rect.top === 0 && rect.bottom === rect.map.height
    : rect.left === 0 && rect.right === rect.map.width

/** Without its last row or column there is no table either. */
const remove =
  (part: 'row' | 'column'): Command =>
  (state, dispatch) => {
    if (!isInTable(state)) return false
    const rect = selectedRect(state)
    if (whole(rect, part)) return deleteTable(state, dispatch)
    const command = part === 'row' ? deleteRow : deleteColumn
    return command(state, (tr) => {
      const { tableStart, map, top, bottom, left, right } = rect
      const rows = map.height - (part === 'row' ? bottom - top : 0)
      const columns = map.width - (part === 'column' ? right - left : 0)
      dispatch?.(goTo(tr, tableStart, Math.min(top, rows - 1), Math.min(left, columns - 1)))
    })
  }

const append =
  (part: 'row' | 'column'): Command =>
  (state, dispatch) => {
    const rect = selectedRect(state)
    const { map, tableStart } = rect
    const tr =
      part === 'row' ? addRow(state.tr, rect, map.height) : addColumn(state.tr, rect, map.width)
    dispatch?.(
      part === 'row' ? goTo(tr, tableStart, map.height, 0) : goTo(tr, tableStart, 0, map.width),
    )
    return true
  }

/** The new row or column is where writing goes on. */
const insert =
  (command: Command, row: 0 | 1, column: 0 | 1): Command =>
  (state, dispatch) => {
    const { tableStart, top, bottom, left, right } = selectedRect(state)
    return command(state, (tr) =>
      dispatch?.(goTo(tr, tableStart, row ? bottom : top, column ? right : left)),
    )
  }

const align =
  (to: Alignment): Command =>
  (state, dispatch) => {
    const { map, tableStart, left, right } = selectedRect(state)
    const tr = state.tr
    for (const at of new Set(
      map.cellsInRect({ left, right, top: 0, bottom: map.height }).map((cell) => tableStart + cell),
    ))
      // Left is how columns are without saying so.
      tr.setNodeMarkup(at, undefined, {
        ...tr.doc.nodeAt(at)!.attrs,
        align: to === 'left' ? null : to,
      })
    dispatch?.(tr)
    return true
  }

const commands = {
  rowAbove: insert(addRowBefore, 0, 0),
  rowBelow: insert(addRowAfter, 1, 0),
  columnLeft: insert(addColumnBefore, 0, 0),
  columnRight: insert(addColumnAfter, 0, 1),
  deleteRow: remove('row'),
  deleteColumn: remove('column'),
  deleteTable: deleteTable as Command,
  lastRow: append('row'),
  lastColumn: append('column'),
  alignLeft: align('left'),
  alignCenter: align('center'),
  alignRight: align('right'),
}
export type TableAction = keyof typeof commands
export const changeTable = (editor: Editor, action: TableAction) =>
  inTable(editor) && run(editor, commands[action])

const emptyCells = (type: string, columns: number): JSONContent => ({
  type: 'tableRow',
  content: Array.from({ length: columns }, () => ({ type, content: [{ type: 'paragraph' }] })),
})
/** A new table with the cursor in its first cell. */
export function insertTable(editor: Editor) {
  const table = editor.schema.nodeFromJSON({
    type: 'table',
    content: [emptyCells('tableHeader', 3), emptyCells('tableCell', 3), emptyCells('tableCell', 3)],
  })
  const tr = editor.state.tr
  const start = tr.selection.$from
  const line = start.parent
  // An empty line gives its place to the table.
  const replaced = line.type.name === 'paragraph' && !line.content.size
  const at = replaced ? start.before() : start.after()
  const parent = start.node(start.depth - 1)
  const index = start.index(start.depth - 1)
  if (replaced && parent.canReplaceWith(index, index + 1, table.type))
    tr.replaceWith(at, start.after(), table)
  else tr.insert(start.after(), table)
  const placed = tr.doc.nodeAt(at)?.type.name === 'table' ? at : start.after()
  editor.view.dispatch(goTo(tr, placed + 1, 0, 0))
  editor.view.focus()
}

const roles: Record<string, string> = {
  table: 'table',
  tableRow: 'row',
  tableHeader: 'header_cell',
  tableCell: 'cell',
}
const cell = (name: string, tag: 'th' | 'td') =>
  Node.create({
    name,
    content: 'paragraph+',
    isolating: true,
    addAttributes: () => ({
      align: {
        default: null,
        parseHTML: (element) =>
          alignmentOf(element.style.textAlign || element.getAttribute('align')),
        renderHTML: ({ align: to }) => (to ? { style: `text-align: ${to}` } : {}),
      },
      // Markdown has no merged cells or widths, but the editing commands expect these.
      colspan: { default: 1, rendered: false, parseHTML: () => 1 },
      rowspan: { default: 1, rendered: false, parseHTML: () => 1 },
      colwidth: { default: null, rendered: false, parseHTML: () => null },
    }),
    parseHTML: () => [{ tag }],
    renderHTML: ({ HTMLAttributes }) => [tag, HTMLAttributes, 0],
  })

export const NoteTable = Node.create({
  name: 'table',
  // Before lists, which also use Tab.
  priority: 200,
  group: 'block',
  content: 'tableRow+',
  isolating: true,
  extendNodeSchema: ({ name }) => (roles[name] ? { tableRole: roles[name] } : {}),
  parseHTML: () => [{ tag: 'table' }],
  renderHTML: () => ['div', { class: 'note-table' }, ['table', ['tbody', 0]]],
  addKeyboardShortcuts() {
    const clear = () => {
      const { selection } = this.editor.state
      if (!(selection instanceof CellSelection)) return false
      return selection.isColSelection() && selection.isRowSelection()
        ? changeTable(this.editor, 'deleteTable')
        : false
    }
    return {
      Tab: () => step(this.editor, 1),
      'Shift-Tab': () => step(this.editor, -1),
      Enter: () => down(this.editor),
      Backspace: clear,
      Delete: clear,
    }
  },
  addProseMirrorPlugins: () => [
    new Plugin({
      props: {
        transformPasted: (slice, view) => (isInTable(view.state) ? fitInCell(slice) : slice),
      },
      appendTransaction: (transactions, _before, state) => {
        if (!transactions.some((transaction) => transaction.docChanged)) return null
        const tr = tidy(state.doc, state.tr)
        return tr.docChanged ? tr : null
      },
    }),
    tableEditing(),
  ],
})
export const tableNodes = [
  NoteTable,
  Node.create({
    name: 'tableRow',
    content: '(tableCell | tableHeader)+',
    parseHTML: () => [{ tag: 'tr' }],
    renderHTML: () => ['tr', 0],
  }),
  cell('tableHeader', 'th'),
  cell('tableCell', 'td'),
]
