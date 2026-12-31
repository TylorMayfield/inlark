import { Modal } from '@inlark/ui'
import { Notebook, Search } from '@inlark/ui/icons'
import { useRef, useState } from 'react'
import type { NotePage } from './contracts'
import { pagesNamed, titleOf } from './model'
import { PageIcon } from './PageIcon'
import { useNotes } from './runtime'

/** The way to move a page without dragging it. */
export function MoveDialog({ page, close }: { page: NotePage; close: () => void }) {
  const { tree, arrange } = useNotes()
  const [query, setQuery] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  // A page can't go inside itself.
  const places = pagesNamed(
    [...tree.byId.values()].filter((other) => !tree.within(other.id, page.id)),
    query,
    60,
  )
  const move = (parent: string | null) => {
    close()
    void arrange(page.id, parent, null)
  }
  return (
    <Modal
      open
      onOpenChange={(open) => !open && close()}
      title={`Move “${titleOf(page)}”`}
      className="w-[min(440px,calc(100vw-40px))]"
      initialFocus={field}
    >
      <div
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
          event.preventDefault()
          const rows = [...(list.current?.querySelectorAll<HTMLElement>('button') ?? [])]
          const at = rows.indexOf(document.activeElement as HTMLElement)
          const next = at + (event.key === 'ArrowDown' ? 1 : -1)
          ;(next < 0 ? field.current : rows[Math.min(next, rows.length - 1)])?.focus()
        }}
      >
        <label className="note-search">
          <Search size={15} aria-hidden />
          <input
            ref={field}
            type="text"
            aria-label="Find a page"
            placeholder="Find a page"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || !query.trim() || !places[0]) return
              event.preventDefault()
              move(places[0].id)
            }}
          />
        </label>
        <div ref={list} className="note-places">
          {!query.trim() && (
            <button type="button" onClick={() => move(null)}>
              <Notebook size={16} strokeWidth={1.65} aria-hidden />
              <span>Top level</span>
            </button>
          )}
          {places.map((place) => (
            <button key={place.id} type="button" onClick={() => move(place.id)}>
              <PageIcon icon={place.icon} />
              <span>{titleOf(place)}</span>
              <small>
                {tree
                  .above(place.id)
                  .map((above) => titleOf(above))
                  .join(' / ')}
              </small>
            </button>
          ))}
          {!!query.trim() && !places.length && <p>No page is called that.</p>}
        </div>
      </div>
    </Modal>
  )
}
