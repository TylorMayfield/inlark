import { Button, EmptyState, IconButton, Modal, Notice, useContextMenuTrigger } from '@inlark/ui'
import { Notebook, Plus, Search, Trash2, X } from '@inlark/ui/icons'
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { shortDate } from '../mail-date'
import { ScreenHeader } from '../ScreenHeader'
import type { NoteMatch, NotePage } from './contracts'
import { notesError, titleOf } from './model'
import { MoveDialog } from './MoveDialog'
import { NotePageScreen } from './NotePage'
import { pageMenu } from './page-menu'
import { NotesOutsideProvider, type NotesOutside } from './outside'
import { PageIcon } from './PageIcon'
import { useNotes } from './runtime'
import './notes.css'

const byNewest = (a: NotePage, b: NotePage) => b.updated.localeCompare(a.updated)

export function NotesWorkspace({ active, outside }: { active: boolean; outside: NotesOutside }) {
  const notes = useNotes()
  const { place, failure, pages, reload } = notes
  const field = useRef<HTMLInputElement>(null)
  const [searching, setSearching] = useState(0)
  useNotesShortcuts(active, () => {
    notes.open({ kind: 'all' })
    setSearching((n) => n + 1)
  })
  useEffect(() => {
    if (!searching) return
    field.current?.focus()
    field.current?.select()
  }, [searching])
  return (
    <div className="notes">
      {failure && !pages ? (
        <Notice
          layout="page"
          className="min-h-0 flex-1"
          title="Your notes couldn’t be opened."
          action={{ label: 'Try again', run: () => void reload() }}
        >
          {failure.message}
        </Notice>
      ) : place.kind === 'page' ? (
        <NotesOutsideProvider value={outside}>
          <NotePageScreen id={place.id} />
        </NotesOutsideProvider>
      ) : place.kind === 'trash' ? (
        <TrashScreen />
      ) : (
        <AllNotes field={field} />
      )}
      <Message />
    </div>
  )
}

function useNotesShortcuts(active: boolean, search: () => void) {
  const notes = useNotes()
  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined)
  useLayoutEffect(() => {
    keys.current = (event) => {
      if (!active || event.defaultPrevented || event.isComposing) return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('dialog, [role="dialog"], [role="menu"], [role="listbox"]')) return
      const modified = event.metaKey || event.ctrlKey
      const typing = !!target?.closest('input, textarea, select, [contenteditable]')
      if (event.altKey || event.shiftKey) return
      const key = event.key.toLowerCase()
      const run =
        modified && key === 'k'
          ? search
          : modified && key === 'f' && notes.place.kind === 'all'
            ? search
            : modified && key === '['
              ? notes.back
              : !modified && !typing && key === '/'
                ? search
                : !modified && !typing && key === 'n' && !event.repeat && notes.pages
                  ? () => void notes.create()
                  : undefined
      if (!run) return
      event.preventDefault()
      run()
    }
  })
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keys.current(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])
}

/** What just happened, with the way to take it back. */
function Message() {
  const { message, setMessage } = useNotes()
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(null), message.action ? 10_000 : 6000)
    return () => clearTimeout(timer)
  }, [message, setMessage])
  if (!message) return null
  return (
    <div role="status" className="note-message">
      <span>{message.text}</span>
      {message.action && (
        <Button
          size="small"
          onClick={() => {
            setMessage(null)
            message.action!.run()
          }}
        >
          {message.action.label}
        </Button>
      )}
      <IconButton label="Dismiss" onClick={() => setMessage(null)}>
        <X size={14} aria-hidden />
      </IconButton>
    </div>
  )
}

function AllNotes({ field }: { field: RefObject<HTMLInputElement | null> }) {
  const notes = useNotes()
  const { pages, tree, query, setQuery, services, open } = notes
  const [found, setFound] = useState<{ query: string; matches: NoteMatch[] } | null>(null)
  const [problem, setProblem] = useState('')
  const [moving, setMoving] = useState<NotePage | null>(null)
  const list = useRef<HTMLUListElement>(null)
  const wanted = query.trim()
  useEffect(() => {
    setProblem('')
    if (!wanted) {
      setFound(null)
      return
    }
    let active = true
    const timer = setTimeout(
      () =>
        services.search(wanted).then(
          (matches) => active && setFound({ query: wanted, matches }),
          (cause: unknown) => active && setProblem(notesError(cause).message),
        ),
      60,
    )
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [wanted, services, pages])
  const live = [...tree.byId.values()]
  const rows = wanted
    ? (found?.matches ?? []).flatMap(({ id, snippet }) => {
        const page = tree.byId.get(id)
        return page ? [{ page, text: snippet }] : []
      })
    : live.sort(byNewest).map((page) => ({ page, text: page.preview }))
  const step = (by: number) => {
    const all = [...(list.current?.querySelectorAll<HTMLElement>('button') ?? [])]
    const next = all.indexOf(document.activeElement as HTMLElement) + by
    if (next < 0) field.current?.focus()
    else all[Math.min(next, all.length - 1)]?.focus()
  }
  const create = (title?: string) => void notes.create(title ? { title } : {})
  return (
    <>
      <ScreenHeader title="Notes" count={live.length || undefined} bordered={false}>
        <Button onClick={() => create()} disabled={!pages}>
          <Plus size={14} aria-hidden /> New page
        </Button>
      </ScreenHeader>
      {pages && !live.length ? (
        <EmptyState
          icon={Notebook}
          title="A place for your notes"
          description="Write pages, link them together, and add pictures, videos and PDFs. They’re plain files on this computer."
        >
          <Button variant="primary" onClick={() => create()}>
            Write your first page
          </Button>
        </EmptyState>
      ) : (
        <div
          className="notes-list"
          onKeyDown={(event) => {
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
            event.preventDefault()
            step(event.key === 'ArrowDown' ? 1 : -1)
          }}
        >
          <label className="note-search">
            <Search size={15} aria-hidden />
            <input
              ref={field}
              type="text"
              aria-label="Search notes"
              placeholder="Search everything you wrote"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && query) {
                  event.stopPropagation()
                  setQuery('')
                } else if (event.key === 'Enter' && wanted && found?.query === wanted) {
                  if (rows[0]) open({ kind: 'page', id: rows[0].page.id })
                  else create(wanted)
                }
              }}
            />
            {query && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setQuery('')
                  field.current?.focus()
                }}
              >
                <X size={13} aria-hidden />
              </button>
            )}
          </label>
          {problem && <Notice className="mt-3">{problem}</Notice>}
          <ul ref={list}>
            {rows.map(({ page, text }) => (
              <NoteRow
                key={page.id}
                page={page}
                text={text}
                words={wanted}
                path={tree
                  .above(page.id)
                  .map((above) => titleOf(above))
                  .join(' / ')}
                open={() => open({ kind: 'page', id: page.id })}
                move={() => setMoving(page)}
              />
            ))}
          </ul>
          {wanted && found?.query === wanted && !rows.length && (
            <div className="notes-none">
              <p>Nothing you wrote matches “{wanted}”.</p>
              <Button onClick={() => create(wanted)}>
                <Plus size={14} aria-hidden /> New page called “{wanted}”
              </Button>
            </div>
          )}
        </div>
      )}
      {moving && <MoveDialog page={moving} close={() => setMoving(null)} />}
    </>
  )
}

/** Marks the words that were searched for. */
function Marked({ text, words }: { text: string; words: string }) {
  const parts = words.split(/\s+/).filter(Boolean)
  if (!parts.length) return text
  const pattern = new RegExp(
    `(${parts.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`,
    'gi',
  )
  return text.split(pattern).map((part, at) => (at % 2 ? <mark key={at}>{part}</mark> : part))
}

function NoteRow({
  page,
  text,
  words,
  path,
  open,
  move,
}: {
  page: NotePage
  text: string
  words: string
  path: string
  open: () => void
  move: () => void
}) {
  const notes = useNotes()
  const menu = useContextMenuTrigger(() => pageMenu(notes, page, move), 'Page actions')
  return (
    <li>
      <button type="button" className="notes-row" onClick={open} {...menu}>
        <PageIcon icon={page.icon} size={18} />
        <span className="notes-row-text">
          <span>
            <strong>
              <Marked text={titleOf(page)} words={words} />
            </strong>
            {path && <small>{path}</small>}
          </span>
          <span>{text ? <Marked text={text} words={words} /> : 'Empty page'}</span>
        </span>
        <time dateTime={page.updated}>{shortDate(page.updated)}</time>
      </button>
    </li>
  )
}

function TrashScreen() {
  const notes = useNotes()
  const { pages } = notes
  const [removing, setRemoving] = useState<NotePage | null>(null)
  const deleted = (pages ?? []).filter((page) => page.deleted)
  const ids = new Set(deleted.map(({ id }) => id))
  // What went along with a page comes back with it, so only the page itself is listed.
  const rows = deleted
    .filter((page) => !page.parent || !ids.has(page.parent))
    .sort((a, b) => b.deleted!.localeCompare(a.deleted!))
  const inside = (id: string): number =>
    deleted.filter((page) => page.parent === id).reduce((sum, page) => sum + 1 + inside(page.id), 0)
  const withPages = (page: NotePage) => {
    const count = inside(page.id)
    return count ? `${count} ${count === 1 ? 'page' : 'pages'} inside` : ''
  }
  return (
    <>
      <ScreenHeader title="Trash" count={rows.length || undefined} bordered={false} />
      {!rows.length ? (
        <EmptyState
          icon={Trash2}
          title="Trash is empty"
          description="Pages you move here stay until you delete them for good."
        />
      ) : (
        <div className="notes-list">
          <ul>
            {rows.map((page) => (
              <li key={page.id} className="notes-trashed">
                <button
                  type="button"
                  className="notes-row"
                  onClick={() => notes.open({ kind: 'page', id: page.id })}
                >
                  <PageIcon icon={page.icon} size={18} />
                  <span className="notes-row-text">
                    <span>
                      <strong>{titleOf(page)}</strong>
                      <small>{withPages(page)}</small>
                    </span>
                    <span>{page.preview || 'Empty page'}</span>
                  </span>
                  <time dateTime={page.deleted!}>{shortDate(page.deleted!)}</time>
                </button>
                <Button size="small" onClick={() => void notes.restore(page.id)}>
                  Restore
                </Button>
                <Button size="small" variant="ghost" onClick={() => setRemoving(page)}>
                  Delete
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {removing && (
        <Modal
          open
          onOpenChange={(open) => !open && setRemoving(null)}
          title={`Delete “${titleOf(removing)}” for good?`}
          description={
            withPages(removing)
              ? `This also deletes the ${withPages(removing)}. It can’t be undone.`
              : 'This can’t be undone.'
          }
          className="w-[min(420px,calc(100vw-40px))]"
        >
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setRemoving(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                void notes.remove(removing.id)
                setRemoving(null)
              }}
            >
              Delete for good
            </Button>
          </div>
        </Modal>
      )}
    </>
  )
}
