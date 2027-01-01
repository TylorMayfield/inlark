import { Button, EmptyState, Notice, Spinner } from '@inlark/ui'
import { Bookmark as BookmarkIcon, Link2, Search, Trash2, X } from '@inlark/ui/icons'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useSettled } from '../jira/queries'
import { ScreenHeader } from '../ScreenHeader'
import { BookmarkEditor } from './BookmarkEditor'
import { BookmarkRow } from './BookmarkRow'
import { pastedLink, placeCount, placeName, queryFor, raindropError, savesTo } from './model'
import { RaindropConnect } from './RaindropConnect'
import { useBookmarks, useRaindrop, useRaindropAccount, useShelf } from './runtime'

export function RaindropWorkspace({ active }: { active: boolean }) {
  const account = useRaindropAccount()
  const shelf = useShelf(!!account.data)
  const failure = account.error ?? shelf.error
  const error = failure && raindropError(failure)
  if (account.isPending) return <div className="raindrop" />
  if (error?.kind === 'signIn')
    return (
      <div className="raindrop">
        <RaindropConnect reason={error.message} />
      </div>
    )
  if (account.error)
    return (
      <Notice
        layout="page"
        className="min-h-0 flex-1"
        title="Raindrop couldn’t be opened."
        action={{ label: 'Try again', run: () => void account.refetch() }}
      >
        {error!.message}
      </Notice>
    )
  return (
    <div className="raindrop">
      {account.data ? <Bookmarks active={active} /> : <RaindropConnect />}
    </div>
  )
}

function Bookmarks({ active }: { active: boolean }) {
  const raindrop = useRaindrop()
  const { place, text, setText, editing, setEditing } = raindrop
  const shelf = useShelf(true).data
  const field = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const [saving, setSaving] = useState(false)

  const trashed = place.kind === 'trash'
  const link = trashed ? undefined : pastedLink(text)
  const words = useSettled(link ? '' : text.trim())
  const found = useBookmarks(queryFor(place, words), true)
  const { bookmarks, hasNextPage, isFetchingNextPage, fetchNextPage } = found

  useEffect(() => {
    const target = end.current
    if (!target || !hasNextPage || isFetchingNextPage || found.isFetchNextPageError) return
    const watcher = new IntersectionObserver(
      ([entry]) => entry?.isIntersecting && void fetchNextPage(),
      { rootMargin: '400px' },
    )
    watcher.observe(target)
    return () => watcher.disconnect()
  }, [hasNextPage, isFetchingNextPage, found.isFetchNextPageError, fetchNextPage])

  const rows = () => [...(list.current?.querySelectorAll<HTMLElement>('.raindrop-open') ?? [])]
  const step = (by: number) => {
    const all = rows()
    const next = all.indexOf(document.activeElement as HTMLElement) + by
    if (next < 0) field.current?.focus()
    else all[Math.min(next, all.length - 1)]?.focus()
  }
  /** Closes the editor and returns to the row it was opened from. */
  const closeEditor = (id: number) => {
    setEditing(null)
    requestAnimationFrame(() =>
      list.current?.querySelector<HTMLElement>(`[data-bookmark="${id}"]`)?.focus(),
    )
  }
  const save = async () => {
    if (!link || saving) return
    setSaving(true)
    const typed = text
    const done = await raindrop.save(link, savesTo(place))
    setSaving(false)
    // What didn't get saved stays in the field, and so does anything typed meanwhile.
    if (done) setText((now) => (now === typed ? '' : now))
  }
  useShortcuts(active, {
    search: () => {
      field.current?.focus()
      field.current?.select()
    },
    paste: (pasted) => {
      setText(pasted)
      field.current?.focus()
    },
  })

  const failure = found.error && raindropError(found.error)
  return (
    <>
      <ScreenHeader
        title={placeName(place, shelf)}
        count={words ? undefined : placeCount(place, shelf) || undefined}
        bordered={false}
      />
      <div
        className="raindrop-list"
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
          if ((event.target as Element).closest('.raindrop-editor')) return
          event.preventDefault()
          step(event.key === 'ArrowDown' ? 1 : -1)
        }}
      >
        <form
          className="raindrop-bar"
          data-link={!!link || undefined}
          onSubmit={(event) => {
            event.preventDefault()
            if (link) void save()
            else rows()[0]?.focus()
          }}
        >
          {link ? <Link2 size={15} aria-hidden /> : <Search size={15} aria-hidden />}
          <input
            ref={field}
            type="text"
            aria-label={trashed ? 'Search the trash' : 'Search bookmarks, or paste a link to save'}
            placeholder={trashed ? 'Search the trash' : 'Search, or paste a link to save it'}
            spellCheck={false}
            value={text}
            onChange={(event) => setText(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || !text) return
              event.stopPropagation()
              setText('')
            }}
          />
          {link ? (
            <Button type="submit" size="small" variant="primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          ) : (
            text && (
              <button type="button" aria-label="Clear the search" onClick={() => setText('')}>
                <X size={14} aria-hidden />
              </button>
            )
          )}
        </form>
        {failure && (
          <Notice
            className="mt-3"
            action={
              failure.kind === 'signIn'
                ? undefined
                : {
                    label: 'Try again',
                    run: () =>
                      void (found.isFetchNextPageError ? fetchNextPage() : found.refetch()),
                  }
            }
          >
            {failure.message}
          </Notice>
        )}
        {bookmarks && bookmarks.length > 0 ? (
          <ul ref={list} aria-label={placeName(place, shelf)} aria-busy={found.isPlaceholderData}>
            {bookmarks.map((bookmark) => (
              <li key={bookmark.id}>
                {editing === bookmark.id && !trashed ? (
                  <BookmarkEditor bookmark={bookmark} done={() => closeEditor(bookmark.id)} />
                ) : (
                  <BookmarkRow bookmark={bookmark} trashed={trashed} />
                )}
              </li>
            ))}
          </ul>
        ) : found.isPending ? (
          <div className="raindrop-waiting">
            <Spinner />
          </div>
        ) : (
          !failure && (
            <EmptyState
              icon={trashed ? Trash2 : BookmarkIcon}
              title={words ? 'Nothing found' : trashed ? 'The trash is empty' : 'Nothing here yet'}
              description={
                words
                  ? 'Try other words, or look in All bookmarks.'
                  : trashed
                    ? undefined
                    : 'Paste a link above to save it.'
              }
            />
          )
        )}
        <div ref={end} className="raindrop-end">
          {isFetchingNextPage && <Spinner />}
        </div>
      </div>
    </>
  )
}

/** `/` searches, and a link pasted anywhere on the tab is ready to be saved. */
function useShortcuts(
  active: boolean,
  actions: { search: () => void; paste: (text: string) => void },
) {
  const latest = useRef(actions)
  useLayoutEffect(() => {
    latest.current = actions
  })
  useEffect(() => {
    if (!active) return
    const busy = (event: Event) => {
      const target = event.target instanceof Element ? event.target : null
      return (
        event.defaultPrevented ||
        !!target?.closest(
          'input, textarea, select, [contenteditable], [role="dialog"], [role="menu"], [role="listbox"]',
        )
      )
    }
    const key = (event: KeyboardEvent) => {
      const modified = event.metaKey || event.ctrlKey
      const name = event.key.toLowerCase()
      const wanted = modified ? name === 'f' || name === 'k' : name === '/' && !busy(event)
      if (!wanted || event.altKey || event.shiftKey || event.defaultPrevented) return
      event.preventDefault()
      latest.current.search()
    }
    const paste = (event: ClipboardEvent) => {
      const text = event.clipboardData?.getData('text/plain').trim() ?? ''
      if (busy(event) || !pastedLink(text)) return
      event.preventDefault()
      latest.current.paste(text)
    }
    window.addEventListener('keydown', key)
    window.addEventListener('paste', paste)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('paste', paste)
    }
  }, [active])
}
