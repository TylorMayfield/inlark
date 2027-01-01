import { useContextMenu } from '@inlark/ui'
import { MoreHorizontal, Plus } from '@inlark/ui/icons'
import type { Editor } from '@tiptap/react'
import { selectedRect } from '@tiptap/pm/tables'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { tableMenus } from './table-actions'
import { changeTable, inTable } from './tables'

type Place = Pick<CSSProperties, 'left' | 'top' | 'width' | 'height'>
type Places = { column: Place | null; row: Place; addColumn: Place; addRow: Place }

/** Where the controls go around the table the cursor is in. */
function placesIn(editor: Editor, holder: HTMLElement): Places | null {
  if (!inTable(editor)) return null
  const rect = selectedRect(editor.state)
  const frame = editor.view.nodeDOM(rect.tableStart - 1)
  const table = frame instanceof HTMLElement ? frame.querySelector('table') : null
  const row = table?.rows[rect.top]
  const last = table?.rows[rect.bottom - 1]
  const first = row?.cells[rect.left]
  const end = row?.cells[rect.right - 1]
  if (!table || !row || !last || !first || !end) return null
  const origin = holder.getBoundingClientRect()
  const box = (frame as HTMLElement).getBoundingClientRect()
  const whole = table.getBoundingClientRect()
  // A wide table scrolls inside its frame.
  const right = Math.min(box.right, whole.right)
  const left = Math.max(box.left, first.getBoundingClientRect().left)
  const until = Math.min(right, end.getBoundingClientRect().right)
  const top = row.getBoundingClientRect().top
  return {
    column:
      until - left > 24
        ? { left: left - origin.left, top: whole.top - origin.top, width: until - left }
        : null,
    row: {
      left: box.left - origin.left,
      top: top - origin.top,
      height: last.getBoundingClientRect().bottom - top,
    },
    addColumn: {
      left: right - origin.left,
      top: whole.top - origin.top,
      height: whole.height,
    },
    addRow: {
      left: box.left - origin.left,
      top: whole.bottom - origin.top,
      width: right - box.left,
    },
  }
}

/** Adding, removing and aligning rows and columns. Only there while someone is in a table. */
export function TableTools({ editor }: { editor: Editor }) {
  const menu = useContextMenu()
  const holder = useRef<HTMLDivElement>(null)
  const [places, setPlaces] = useState<Places | null>(null)

  useEffect(() => {
    const text = editor.view.dom
    let here = editor.isFocused
    let frame = 0
    const place = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const next =
          here && holder.current && !editor.isDestroyed ? placesIn(editor, holder.current) : null
        setPlaces((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next))
      })
    }
    const focus = (event: FocusEvent) => {
      const target = event.target as Element
      here =
        text.contains(target) ||
        !!holder.current?.contains(target) ||
        (here && !!target.closest?.('[data-context-menu-popup]'))
      place()
    }
    const observer = new ResizeObserver(place)
    observer.observe(text)
    editor.on('transaction', place)
    document.addEventListener('focusin', focus)
    text.addEventListener('scroll', place, true)
    place()
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      editor.off('transaction', place)
      document.removeEventListener('focusin', focus)
      text.removeEventListener('scroll', place, true)
    }
  }, [editor])

  const open = (kind: keyof typeof tableMenus, button: HTMLElement) => {
    const box = button.getBoundingClientRect()
    menu?.show({
      x: box.left,
      y: box.bottom,
      label: kind === 'column' ? 'Column' : 'Row',
      origin: editor.view.dom,
      items: tableMenus[kind].flatMap((group, at) => [
        ...(at ? [{ separator: true } as const] : []),
        ...group.map(({ action, label, icon: Icon, danger }) => ({
          label,
          danger,
          icon: <Icon size={14} />,
          onSelect: () => void changeTable(editor, action),
        })),
      ]),
    })
  }
  return (
    <div
      ref={holder}
      className="note-table-tools"
      // The cursor stays in its cell.
      onMouseDown={(event) => event.preventDefault()}
    >
      {places?.column && (
        <span style={places.column} data-part="column">
          <button
            type="button"
            tabIndex={-1}
            aria-label="Column actions"
            title="Column"
            onClick={(event) => open('column', event.currentTarget)}
          >
            <MoreHorizontal size={13} aria-hidden />
          </button>
        </span>
      )}
      {places && (
        <>
          <span style={places.row} data-part="row">
            <button
              type="button"
              tabIndex={-1}
              aria-label="Row actions"
              title="Row"
              onClick={(event) => open('row', event.currentTarget)}
            >
              <MoreHorizontal size={13} className="rotate-90" aria-hidden />
            </button>
          </span>
          <button
            type="button"
            tabIndex={-1}
            style={places.addColumn}
            data-part="add-column"
            aria-label="Add column"
            title="Add column"
            onClick={() => changeTable(editor, 'lastColumn')}
          >
            <Plus size={12} aria-hidden />
          </button>
          <button
            type="button"
            tabIndex={-1}
            style={places.addRow}
            data-part="add-row"
            aria-label="Add row"
            title="Add row"
            onClick={() => changeTable(editor, 'lastRow')}
          >
            <Plus size={12} aria-hidden />
          </button>
        </>
      )}
    </div>
  )
}
