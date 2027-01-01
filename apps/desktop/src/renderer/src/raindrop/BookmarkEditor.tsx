import { IconButton, Select } from '@inlark/ui'
import { Check, Folder, Inbox, Star, X } from '@inlark/ui/icons'
import { useEffect, useRef, useState } from 'react'
import { useBeforeRestart } from '../before-restart'
import type { Bookmark } from './contracts'
import { nested, unsorted, withTags } from './model'
import { Cover } from './BookmarkRow'
import { useRaindrop, useShelf } from './runtime'

/** Edits a bookmark in its place in the list. Everything is saved as soon as it is left. */
export function BookmarkEditor({ bookmark, done }: { bookmark: Bookmark; done: () => void }) {
  const { change } = useRaindrop()
  const shelf = useShelf(true).data
  const [title, setTitle] = useState(bookmark.title)
  const [note, setNote] = useState(bookmark.note)
  const [tag, setTag] = useState('')
  const note_ = useRef<HTMLTextAreaElement>(null)

  const saved = useRef({ title: bookmark.title, note: bookmark.note })
  const commit = async () => {
    const next: { title?: string; note?: string } = {}
    if (title.trim() && title.trim() !== saved.current.title) next.title = title.trim()
    if (note !== saved.current.note) next.note = note
    if (!Object.keys(next).length) return true
    saved.current = { ...saved.current, ...next }
    return change(bookmark, next)
  }
  const addTags = (typed: string) => {
    setTag('')
    const tags = withTags(bookmark.tags, typed)
    if (tags.length > bookmark.tags.length) void change(bookmark, { tags })
  }
  // Also when the list goes away with something still being typed.
  const leave = useRef(commit)
  useEffect(() => {
    leave.current = commit
  })
  useEffect(() => () => void leave.current(), [])
  useBeforeRestart(async () => (await commit()) || 'Your bookmark couldn’t be saved yet.')

  useEffect(() => {
    const field = note_.current
    if (!field) return
    field.style.height = 'auto'
    field.style.height = `${Math.min(field.scrollHeight, 240)}px`
  }, [note])

  const typed = tag.trim().replace(/^#+/, '').toLowerCase()
  const offered = typed
    ? (shelf?.tags ?? [])
        .filter(({ name }) => name.toLowerCase().includes(typed) && !bookmark.tags.includes(name))
        .sort(
          (a, b) =>
            Number(b.name.toLowerCase().startsWith(typed)) -
            Number(a.name.toLowerCase().startsWith(typed)),
        )
        .slice(0, 6)
    : []
  const collections = nested(shelf?.collections ?? [])
  const known =
    bookmark.collection === unsorted || collections.some(({ id }) => id === bookmark.collection)
  return (
    <div
      className="raindrop-editor"
      role="group"
      aria-label={`Edit ${bookmark.title}`}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        event.stopPropagation()
        done()
      }}
    >
      <Cover bookmark={bookmark} />
      <div className="raindrop-fields">
        <input
          aria-label="Title"
          className="raindrop-title"
          value={title}
          autoFocus
          onChange={(event) => setTitle(event.currentTarget.value)}
          onBlur={() => void commit()}
          onKeyDown={(event) => event.key === 'Enter' && !event.nativeEvent.isComposing && done()}
        />
        <textarea
          ref={note_}
          aria-label="Note"
          placeholder="Add a note"
          rows={1}
          value={note}
          onChange={(event) => setNote(event.currentTarget.value)}
          onBlur={() => void commit()}
        />
        <div className="raindrop-details">
          <Select
            aria-label="Collection"
            className="raindrop-collection"
            value={String(bookmark.collection)}
            onValueChange={(id) => {
              if (Number(id) !== bookmark.collection)
                void change(bookmark, { collection: Number(id) })
            }}
            options={[
              { value: String(unsorted), label: 'Unsorted', icon: Inbox },
              ...collections.map(({ id, path }) => ({
                value: String(id),
                label: path,
                icon: Folder,
              })),
              ...(known
                ? []
                : [{ value: String(bookmark.collection), label: 'Collection', icon: Folder }]),
            ]}
          />
          <div className="raindrop-tagging">
            {bookmark.tags.map((name) => (
              <span key={name} className="raindrop-tag">
                {name}
                <button
                  type="button"
                  aria-label={`Remove the tag ${name}`}
                  onClick={() =>
                    void change(bookmark, { tags: bookmark.tags.filter((one) => one !== name) })
                  }
                >
                  <X size={10} aria-hidden />
                </button>
              </span>
            ))}
            <input
              aria-label="Add a tag"
              placeholder="Add a tag"
              value={tag}
              onChange={(event) => setTag(event.currentTarget.value)}
              onBlur={() => addTags(tag)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return
                if (event.key === 'Enter' || event.key === ',') {
                  event.preventDefault()
                  if (tag.trim()) addTags(tag)
                  else if (event.key === 'Enter') done()
                } else if (event.key === 'Backspace' && !tag && bookmark.tags.length)
                  void change(bookmark, { tags: bookmark.tags.slice(0, -1) })
              }}
            />
          </div>
          <IconButton
            label={bookmark.favorite ? 'Remove from favorites' : 'Add to favorites'}
            aria-pressed={bookmark.favorite}
            className="raindrop-favorite"
            onClick={() => void change(bookmark, { favorite: !bookmark.favorite })}
          >
            <Star size={15} aria-hidden />
          </IconButton>
          <IconButton label="Done" onClick={done}>
            <Check size={15} aria-hidden />
          </IconButton>
        </div>
        {offered.length > 0 && (
          <div className="raindrop-tags" aria-label="Your tags">
            {offered.map(({ name }) => (
              <button
                key={name}
                type="button"
                className="raindrop-tag"
                // Keeps the field from saving the half-typed word first.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => addTags(name)}
              >
                {name}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
