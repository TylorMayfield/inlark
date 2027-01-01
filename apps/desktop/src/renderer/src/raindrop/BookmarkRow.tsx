import { Button, ContextMenuTarget, IconButton, type ContextMenuEntry } from '@inlark/ui'
import { ArrowUpRight, Check, Copy, PencilEdit, Star, Trash2, Undo2 } from '@inlark/ui/icons'
import { useEffect, useState } from 'react'
import { copyContextText } from '../ContextMenus'
import { shortDate } from '../mail-date'
import type { Bookmark } from './contracts'
import { useRaindrop } from './runtime'

export function Cover({ bookmark }: { bookmark: Bookmark }) {
  const [failed, setFailed] = useState('')
  const { cover } = bookmark
  return (
    <span className="raindrop-cover" aria-hidden>
      {cover && failed !== cover ? (
        <img
          src={cover}
          alt=""
          loading="lazy"
          decoding="async"
          // The site with the picture doesn't need to know where it is shown.
          referrerPolicy="no-referrer"
          onError={() => setFailed(cover)}
        />
      ) : (
        (bookmark.domain || bookmark.title)
          .replace(/^www\./, '')
          .slice(0, 1)
          .toUpperCase()
      )}
    </span>
  )
}

export function BookmarkRow({ bookmark, trashed }: { bookmark: Bookmark; trashed: boolean }) {
  const { open, setEditing, change, remove, removeForever, restore } = useRaindrop()
  const [copied, setCopied] = useState(false)
  const [asking, setAsking] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])
  const copy = () => copyContextText(bookmark.link).then(() => setCopied(true))
  const edit = () => setEditing(bookmark.id)
  const favorite = () => void change(bookmark, { favorite: !bookmark.favorite })
  const menu: ContextMenuEntry[] = [
    {
      label: 'Open in browser',
      icon: <ArrowUpRight size={14} />,
      onSelect: () => open(bookmark),
    },
    { label: 'Copy link', icon: <Copy size={14} />, onSelect: copy },
    { separator: true },
    ...(trashed
      ? [
          {
            label: 'Restore',
            icon: <Undo2 size={14} />,
            onSelect: () => void restore(bookmark),
          },
          {
            label: 'Delete for good…',
            icon: <Trash2 size={14} />,
            danger: true,
            onSelect: () => setAsking(true),
          },
        ]
      : [
          { label: 'Edit', icon: <PencilEdit size={14} />, onSelect: edit },
          {
            label: bookmark.favorite ? 'Remove from favorites' : 'Add to favorites',
            icon: <Star size={14} />,
            onSelect: favorite,
          },
          {
            label: 'Delete',
            icon: <Trash2 size={14} />,
            danger: true,
            onSelect: () => void remove(bookmark),
          },
        ]),
  ]
  return (
    <ContextMenuTarget label="Bookmark actions" items={menu}>
      <div
        className="raindrop-row"
        data-asking={asking || undefined}
        onKeyDown={(event) => {
          if (event.metaKey || event.ctrlKey || event.altKey) return
          // Keys on a row's own buttons press those buttons.
          if (!(event.target as Element).matches('.raindrop-open')) return
          const key = event.key.toLowerCase()
          const run = trashed
            ? undefined
            : key === 'e'
              ? edit
              : key === 's'
                ? favorite
                : key === 'backspace' || key === 'delete'
                  ? () => void remove(bookmark)
                  : undefined
          if (!run) return
          event.preventDefault()
          run()
        }}
      >
        <button
          type="button"
          className="raindrop-open"
          data-bookmark={bookmark.id}
          title={bookmark.link}
          onClick={() => open(bookmark)}
        >
          <Cover bookmark={bookmark} />
          <span className="raindrop-text">
            <strong>
              <span>{bookmark.title}</span>
              {bookmark.favorite && <Star size={12} aria-label="Favorite" />}
            </strong>
            <span>
              <span className="raindrop-domain">{bookmark.domain}</span>
              {bookmark.tags.slice(0, 4).map((tag) => (
                <span key={tag} className="raindrop-tag">
                  {tag}
                </span>
              ))}
              {bookmark.tags.length > 4 && <span>+{bookmark.tags.length - 4}</span>}
              {bookmark.note.trim() && <span className="raindrop-note">{bookmark.note}</span>}
            </span>
          </span>
        </button>
        {bookmark.created && <time>{shortDate(bookmark.created)}</time>}
        {asking ? (
          <span className="raindrop-tools">
            <Button size="small" variant="ghost" onClick={() => setAsking(false)}>
              Cancel
            </Button>
            <Button
              size="small"
              variant="danger"
              autoFocus
              onClick={() => void removeForever(bookmark)}
            >
              Delete for good
            </Button>
          </span>
        ) : (
          <span className="raindrop-tools">
            <IconButton label={copied ? 'Copied' : 'Copy link'} onClick={() => void copy()}>
              {copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
            </IconButton>
            {trashed ? (
              <IconButton label="Restore" onClick={() => void restore(bookmark)}>
                <Undo2 size={15} aria-hidden />
              </IconButton>
            ) : (
              <IconButton label="Edit" shortcut="E" onClick={edit}>
                <PencilEdit size={15} aria-hidden />
              </IconButton>
            )}
            <IconButton
              label={trashed ? 'Delete for good' : 'Delete'}
              onClick={() => (trashed ? setAsking(true) : void remove(bookmark))}
            >
              <Trash2 size={15} aria-hidden />
            </IconButton>
          </span>
        )}
      </div>
    </ContextMenuTarget>
  )
}
