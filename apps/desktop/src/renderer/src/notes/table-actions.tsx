import {
  InsertColumnLeft,
  InsertColumnRight,
  InsertRowDown,
  InsertRowUp,
  TextAlignCenter,
  TextAlignLeft,
  TextAlignRight,
  Trash2,
  type IconComponent,
} from '@inlark/ui/icons'
import type { TableAction } from './tables'

type Entry = {
  action: TableAction
  label: string
  /** Other words it is found by. */
  words: string
  icon: IconComponent
  danger?: boolean
}
const columns: Entry[] = [
  { action: 'columnLeft', label: 'Add column left', words: 'insert', icon: InsertColumnLeft },
  { action: 'columnRight', label: 'Add column right', words: 'insert', icon: InsertColumnRight },
]
const alignments: Entry[] = [
  { action: 'alignLeft', label: 'Align left', words: 'column text', icon: TextAlignLeft },
  { action: 'alignCenter', label: 'Align center', words: 'column text', icon: TextAlignCenter },
  { action: 'alignRight', label: 'Align right', words: 'column text', icon: TextAlignRight },
]
const rows: Entry[] = [
  { action: 'rowAbove', label: 'Add row above', words: 'insert', icon: InsertRowUp },
  { action: 'rowBelow', label: 'Add row below', words: 'insert', icon: InsertRowDown },
]
const removal = (action: TableAction, label: string): Entry => ({
  action,
  label,
  words: 'remove',
  icon: Trash2,
  danger: true,
})
const [deleteRow, deleteColumn, deleteTable] = [
  removal('deleteRow', 'Delete row'),
  removal('deleteColumn', 'Delete column'),
  removal('deleteTable', 'Delete table'),
]

/** In groups, for the menu of a column or row. */
export const tableMenus = {
  column: [columns, alignments, [deleteColumn, deleteTable]],
  row: [rows, [deleteRow, deleteTable]],
}
/** For the / menu, where a table can be changed without a mouse. */
export const tableActions = [
  ...rows,
  ...columns,
  ...alignments,
  deleteRow,
  deleteColumn,
  deleteTable,
]
