import { useContextMenu, useContextMenuTrigger } from '@inlark/ui'
import {
  ChevronRight,
  Cloud,
  CloudAlert,
  CloudCheck,
  MoreHorizontal,
  Notebook,
  Plus,
  RefreshCw,
  Trash2,
} from '@inlark/ui/icons'
import { useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react'
import { SidebarItem } from '../native-mail/navigation/WorkspaceSidebar'
import { shortDate } from '../mail-date'
import type { NotePage } from './contracts'
import { MoveDialog } from './MoveDialog'
import { titleOf, visibleRows } from './model'
import { pageMenu } from './page-menu'
import { PageIcon } from './PageIcon'
import { useNotes } from './runtime'
import './notes.css'

/** Which part of a row the pointer is over. */
function whereOn(event: DragEvent): Spot['where'] {
  const box = event.currentTarget.getBoundingClientRect()
  const at = (event.clientY - box.top) / box.height
  return at < 0.28 ? 'before' : at > 0.72 ? 'after' : 'inside'
}

/** What a dragged page is called while it is carried. */
export const draggedPage = 'application/x-inlark-page'

type Spot = { id: string; where: 'before' | 'inside' | 'after' }

export function NotesNavigation({
  disabled,
  close,
  openSettings,
}: {
  disabled: boolean
  close: () => void
  openSettings: () => void
}) {
  const notes = useNotes()
  const { tree, expanded, place, pages } = notes
  const [moving, setMoving] = useState<NotePage | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  const [spot, setSpot] = useState<Spot | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const rows = visibleRows(tree, expanded)
  const starred = (pages ?? [])
    .filter((page) => page.starred && !page.deleted)
    .sort((a, b) => titleOf(a).localeCompare(titleOf(b)))
  const openId = place.kind === 'page' ? place.id : undefined
  const [focused, setFocused] = useState<string>()
  // One row can be reached with Tab; the arrow keys go to the others.
  const reachable =
    rows.find(({ page }) => page.id === focused)?.page.id ??
    rows.find(({ page }) => page.id === openId)?.page.id ??
    rows[0]?.page.id

  // A page opened from a link or search shows where it belongs.
  const shown = useRef<string>(undefined)
  const loaded = !!pages
  useLayoutEffect(() => {
    if (!openId || !loaded || shown.current === openId) return
    shown.current = openId
    for (const above of tree.above(openId))
      if (!expanded.has(above.id)) notes.toggle(above.id, true)
    list.current?.querySelector(`[data-page="${CSS.escape(openId)}"]`)?.scrollIntoView({
      block: 'nearest',
    })
  })

  const show = (id: string) => {
    notes.open({ kind: 'page', id })
    close()
  }
  const focus = (id: string | undefined) => {
    if (!id) return
    setFocused(id)
    list.current?.querySelector<HTMLElement>(`[data-page="${CSS.escape(id)}"]`)?.focus()
  }
  const keys = (event: KeyboardEvent, at: number) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.target !== event.currentTarget)
      return
    const row = rows[at]!
    const { page } = row
    const isOpen = expanded.has(page.id)
    const used = {
      ArrowDown: () => focus(rows[at + 1]?.page.id),
      ArrowUp: () => focus(rows[at - 1]?.page.id),
      Home: () => focus(rows[0]?.page.id),
      End: () => focus(rows.at(-1)?.page.id),
      ArrowRight: () => {
        if (!row.more) return
        if (isOpen) focus(rows[at + 1]?.page.id)
        else notes.toggle(page.id, true)
      },
      ArrowLeft: () => {
        if (row.more && isOpen) notes.toggle(page.id, false)
        else focus(row.parent ?? undefined)
      },
      Enter: () => show(page.id),
      ' ': () => show(page.id),
    }[event.key]
    if (!used) return
    event.preventDefault()
    used()
  }

  const over = (event: DragEvent, id: string) => {
    if (!dragging || tree.within(id, dragging)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    const where = whereOn(event)
    if (spot?.id !== id || spot.where !== where) setSpot({ id, where })
  }
  const drop = (event: DragEvent, at: number) => {
    const row = rows[at]!
    event.preventDefault()
    setSpot(null)
    setDragging(null)
    if (!dragging || tree.within(row.page.id, dragging)) return
    // From the drop itself: a quick one comes before the last move was drawn.
    const where = whereOn(event)
    if (where === 'inside') void notes.arrange(dragging, row.page.id, null)
    else if (where === 'before') void notes.arrange(dragging, row.parent, row.page.id)
    // Below an open page is the place of its first page inside.
    else if (row.more && expanded.has(row.page.id))
      void notes.arrange(
        dragging,
        row.page.id,
        tree.children(row.page.id).find(({ id }) => id !== dragging)?.id ?? null,
      )
    else {
      const siblings = tree.children(row.parent).filter(({ id }) => id !== dragging)
      const next = siblings[siblings.findIndex(({ id }) => id === row.page.id) + 1]
      void notes.arrange(dragging, row.parent, next?.id ?? null)
    }
  }

  return (
    <div className="notes-navigation">
      <nav aria-label="Notes navigation" className="grid gap-0.5">
        <SidebarItem
          aria-current={place.kind === 'all' ? 'page' : undefined}
          disabled={disabled}
          onClick={() => {
            notes.open({ kind: 'all' })
            close()
          }}
        >
          <Notebook size={16} strokeWidth={1.65} aria-hidden /> All notes
        </SidebarItem>
        <SidebarItem
          aria-current={place.kind === 'trash' ? 'page' : undefined}
          disabled={disabled}
          onClick={() => {
            notes.open({ kind: 'trash' })
            close()
          }}
        >
          <Trash2 size={16} strokeWidth={1.65} aria-hidden /> Trash
        </SidebarItem>
      </nav>
      {starred.length > 0 && (
        <section aria-labelledby="notes-starred">
          <h2 id="notes-starred" className="notes-heading">
            Starred
          </h2>
          <div className="grid gap-px">
            {starred.map((page) => (
              <StarredPage
                key={page.id}
                page={page}
                current={openId === page.id}
                disabled={disabled}
                open={() => show(page.id)}
                move={() => setMoving(page)}
              />
            ))}
          </div>
        </section>
      )}
      <section aria-labelledby="notes-pages">
        <div className="notes-heading">
          <h2 id="notes-pages">Pages</h2>
          <button
            type="button"
            className="note-row-button"
            aria-label="New page"
            title="New page"
            disabled={disabled || !pages}
            onClick={() => {
              void notes.create()
              close()
            }}
          >
            <Plus size={14} aria-hidden />
          </button>
        </div>
        <div
          ref={list}
          role="tree"
          aria-labelledby="notes-pages"
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setSpot(null)
          }}
        >
          {rows.map(({ page, depth, more }, at) => (
            <PageRow
              key={page.id}
              page={page}
              depth={depth}
              more={more}
              expanded={expanded.has(page.id)}
              current={openId === page.id}
              reachable={reachable === page.id}
              spot={spot?.id === page.id ? spot.where : undefined}
              carried={dragging === page.id}
              open={() => {
                setFocused(page.id)
                show(page.id)
              }}
              toggle={() => notes.toggle(page.id)}
              add={() => {
                void notes.create({ parent: page.id })
                close()
              }}
              move={() => setMoving(page)}
              keys={(event) => keys(event, at)}
              dragStart={(event) => {
                event.dataTransfer.effectAllowed = 'all'
                event.dataTransfer.setData(draggedPage, page.id)
                event.dataTransfer.setData('text/plain', titleOf(page))
                setDragging(page.id)
              }}
              dragEnd={() => {
                setDragging(null)
                setSpot(null)
              }}
              dragOver={(event) => over(event, page.id)}
              drop={(event) => drop(event, at)}
            />
          ))}
        </div>
      </section>
      <SyncStatus openSettings={openSettings} disabled={disabled} />
      {moving && <MoveDialog page={moving} close={() => setMoving(null)} />}
    </div>
  )
}

function StarredPage({
  page,
  current,
  disabled,
  open,
  move,
}: {
  page: NotePage
  current: boolean
  disabled: boolean
  open: () => void
  move: () => void
}) {
  const notes = useNotes()
  const menu = useContextMenuTrigger(() => pageMenu(notes, page, move), 'Page actions')
  return (
    <SidebarItem
      className="py-1.5!"
      aria-current={current ? 'page' : undefined}
      disabled={disabled}
      onClick={open}
      {...menu}
    >
      <PageIcon icon={page.icon} />
      <span className="min-w-0 flex-1 truncate">{titleOf(page)}</span>
    </SidebarItem>
  )
}

function PageRow({
  page,
  depth,
  more,
  expanded,
  current,
  reachable,
  spot,
  carried,
  open,
  toggle,
  add,
  move,
  keys,
  dragStart,
  dragEnd,
  dragOver,
  drop,
}: {
  page: NotePage
  depth: number
  more: boolean
  expanded: boolean
  current: boolean
  reachable: boolean
  spot: Spot['where'] | undefined
  carried: boolean
  open: () => void
  toggle: () => void
  add: () => void
  move: () => void
  keys: (event: KeyboardEvent) => void
  dragStart: (event: DragEvent) => void
  dragEnd: () => void
  dragOver: (event: DragEvent) => void
  drop: (event: DragEvent) => void
}) {
  const notes = useNotes()
  const controller = useContextMenu()
  const entries = () => pageMenu(notes, page, move)
  const menu = useContextMenuTrigger(entries, 'Page actions')
  return (
    <div
      role="treeitem"
      aria-level={depth + 1}
      aria-expanded={more ? expanded : undefined}
      aria-selected={current}
      aria-label={titleOf(page)}
      tabIndex={reachable ? 0 : -1}
      data-page={page.id}
      data-spot={spot}
      data-carried={carried || undefined}
      className="note-row"
      style={{ paddingLeft: 4 + Math.min(depth, 8) * 14 }}
      draggable
      onClick={open}
      onContextMenu={menu.onContextMenu}
      onKeyDown={(event) => {
        menu.onKeyDown(event)
        if (!event.defaultPrevented) keys(event)
      }}
      onDragStart={dragStart}
      onDragEnd={dragEnd}
      onDragOver={dragOver}
      onDrop={drop}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-hidden
        className="note-twist"
        data-more={more || undefined}
        onClick={(event) => {
          event.stopPropagation()
          if (more) toggle()
          else open()
        }}
      >
        <ChevronRight size={12} className={expanded ? 'rotate-90' : undefined} />
      </button>
      <PageIcon icon={page.icon} size={15} />
      <span className="min-w-0 flex-1 truncate">{titleOf(page)}</span>
      <span className="note-row-tools">
        <button
          type="button"
          tabIndex={-1}
          className="note-row-button"
          aria-label={`Actions for ${titleOf(page)}`}
          title="More"
          onClick={(event) => {
            event.stopPropagation()
            const box = event.currentTarget.getBoundingClientRect()
            controller?.show({
              x: box.left,
              y: box.bottom,
              items: entries(),
              label: 'Page actions',
              origin: event.currentTarget.closest<HTMLElement>('[role=treeitem]'),
            })
          }}
        >
          <MoreHorizontal size={14} aria-hidden />
        </button>
        <button
          type="button"
          tabIndex={-1}
          className="note-row-button"
          aria-label={`New page inside ${titleOf(page)}`}
          title="New page inside"
          onClick={(event) => {
            event.stopPropagation()
            add()
          }}
        >
          <Plus size={14} aria-hidden />
        </button>
      </span>
    </div>
  )
}

/** Says whether the notes are in the bucket too. */
function SyncStatus({ openSettings, disabled }: { openSettings: () => void; disabled: boolean }) {
  const { bucket, bucketFailure, sync, syncNow } = useNotes()
  if (bucket === undefined && !bucketFailure) return null
  if (!bucket && !bucketFailure)
    return (
      <button type="button" className="notes-sync" disabled={disabled} onClick={openSettings}>
        <Cloud size={14} aria-hidden /> <span>Set up sync</span>
      </button>
    )
  const problem = bucketFailure ?? sync.problem
  const settings = problem && problem.kind !== 'network'
  const { progress } = sync
  const text = sync.running
    ? progress && progress.total > 1
      ? `Syncing ${progress.done} of ${progress.total}…`
      : 'Syncing…'
    : problem
      ? problem.kind === 'network'
        ? 'Offline. Saved on this computer'
        : 'Sync needs attention'
      : bucket?.finished
        ? `Synced ${shortDate(bucket.finished)}`
        : 'Not synced yet'
  const Icon = sync.running ? RefreshCw : problem ? CloudAlert : CloudCheck
  return (
    <button
      type="button"
      className="notes-sync"
      data-problem={settings || undefined}
      disabled={disabled}
      title={problem?.message ?? 'Sync now'}
      onClick={() => (settings ? openSettings() : void syncNow())}
    >
      <Icon
        size={14}
        className={sync.running ? 'motion-safe:animate-spin' : undefined}
        aria-hidden
      />
      <span>{text}</span>
    </button>
  )
}
