import type { ContextMenuEntry } from '@inlark/ui'
import { FolderInput, Plus, Star, Trash2 } from '@inlark/ui/icons'
import type { NotePage } from './contracts'
import type { Notes } from './runtime'

/** What can be done with a page, wherever it is shown. */
export const pageMenu = (notes: Notes, page: NotePage, move: () => void): ContextMenuEntry[] => [
  {
    label: 'New page inside',
    icon: <Plus size={14} />,
    onSelect: () => void notes.create({ parent: page.id }),
  },
  {
    label: page.starred ? 'Remove star' : 'Add star',
    icon: <Star size={14} />,
    onSelect: () => void notes.star(page.id, !page.starred),
  },
  { label: 'Move to…', icon: <FolderInput size={14} />, onSelect: move },
  { separator: true },
  {
    label: 'Move to Trash',
    icon: <Trash2 size={14} />,
    danger: true,
    onSelect: () => void notes.trash(page),
  },
]
