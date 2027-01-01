import { Bookmark, Folder, Inbox, Plus, Star, Trash2, type IconComponent } from '@inlark/ui/icons'
import { useState } from 'react'
import { SidebarItem } from '../native-mail/navigation/WorkspaceSidebar'
import { nested, samePlace, type RaindropPlace } from './model'
import { useRaindrop, useRaindropAccount, useShelf } from './runtime'

const places: {
  kind: 'all' | 'unsorted' | 'favorites' | 'trash'
  label: string
  icon: IconComponent
}[] = [
  { kind: 'all', label: 'All bookmarks', icon: Bookmark },
  { kind: 'unsorted', label: 'Unsorted', icon: Inbox },
  { kind: 'favorites', label: 'Favorites', icon: Star },
  { kind: 'trash', label: 'Trash', icon: Trash2 },
]
/** The tags used most. The rest are behind a button. */
const fewTags = 12

export function RaindropNavigation({ disabled, close }: { disabled: boolean; close: () => void }) {
  const raindrop = useRaindrop()
  const ready = !!useRaindropAccount().data
  const shelf = useShelf(ready).data
  const [naming, setNaming] = useState(false)
  const [allTags, setAllTags] = useState(false)
  if (!ready) return null
  const go = (place: RaindropPlace) => {
    raindrop.go(place)
    close()
  }
  const row = (
    place: RaindropPlace,
    label: string,
    Icon: IconComponent,
    count: number | undefined,
    depth = 0,
  ) => (
    <SidebarItem
      key={JSON.stringify(place)}
      aria-current={samePlace(raindrop.place, place) ? 'page' : undefined}
      disabled={disabled}
      title={label}
      style={depth ? { paddingLeft: 8 + Math.min(depth, 5) * 14 } : undefined}
      onClick={() => go(place)}
    >
      <Icon size={16} strokeWidth={1.65} aria-hidden />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {!!count && (
        <span className="text-[11px] font-normal text-faint tabular-nums">
          {count.toLocaleString()}
        </span>
      )}
    </SidebarItem>
  )
  const tags = [...(shelf?.tags ?? [])].sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name),
  )
  return (
    <nav aria-label="Raindrop navigation" className="raindrop-navigation">
      <div>{places.map(({ kind, label, icon }) => row({ kind }, label, icon, shelf?.[kind]))}</div>
      {shelf && (
        <div>
          <div className="raindrop-heading">
            <h2>Collections</h2>
            <button
              type="button"
              aria-label="New collection"
              title="New collection"
              disabled={disabled}
              onClick={() => setNaming(true)}
            >
              <Plus size={13} aria-hidden />
            </button>
          </div>
          {naming && <NewCollection done={() => setNaming(false)} />}
          {nested(shelf.collections).map(({ id, title, count, depth }) =>
            row({ kind: 'collection', id }, title || 'Untitled', Folder, count, depth),
          )}
        </div>
      )}
      {tags.length > 0 && (
        <div>
          <div className="raindrop-heading">
            <h2>Tags</h2>
            {tags.length > fewTags && (
              <button type="button" onClick={() => setAllTags((open) => !open)}>
                {allTags ? 'Fewer' : `All ${tags.length}`}
              </button>
            )}
          </div>
          <div className="raindrop-tags">
            {(allTags ? tags : tags.slice(0, fewTags)).map(({ name, count }) => (
              <button
                key={name}
                type="button"
                className="raindrop-tag"
                title={`${count.toLocaleString()} ${count === 1 ? 'bookmark' : 'bookmarks'}`}
                aria-current={samePlace(raindrop.place, { kind: 'tag', name }) ? 'page' : undefined}
                disabled={disabled}
                onClick={() => go({ kind: 'tag', name })}
              >
                {name}
              </button>
            ))}
          </div>
        </div>
      )}
    </nav>
  )
}

function NewCollection({ done }: { done: () => void }) {
  const { createCollection } = useRaindrop()
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="raindrop-new"
      onSubmit={(event) => {
        event.preventDefault()
        if (busy || !title.trim()) return
        setBusy(true)
        void createCollection(title).then((made) => (made ? done() : setBusy(false)))
      }}
    >
      <Folder size={16} strokeWidth={1.65} aria-hidden />
      <input
        aria-label="Name of the new collection"
        placeholder="Name"
        autoFocus
        value={title}
        readOnly={busy}
        onChange={(event) => setTitle(event.currentTarget.value)}
        onBlur={() => !title.trim() && done()}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return
          event.stopPropagation()
          done()
        }}
      />
    </form>
  )
}
