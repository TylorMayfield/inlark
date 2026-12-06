import { useState, type KeyboardEvent, type MouseEvent } from 'react'
import { useContextMenu, type ContextMenuEntry } from '@inlark/ui'
import type { StorageEntry, StorageFolder } from './contracts'
import { formatBytes, mapSegments, ringPath } from './model'

export function StorageMap({
  folder,
  open,
  actions,
}: {
  folder: StorageFolder
  open: (entry: StorageEntry) => void
  actions: (entry: StorageEntry) => ContextMenuEntry[]
}) {
  const [hovered, setHovered] = useState<StorageEntry>()
  const menu = useContextMenu()
  const segments = mapSegments(folder)
  const active = hovered ?? folder.entry
  const parent = folder.breadcrumbs.at(-2)
  function context(
    event: MouseEvent<SVGPathElement> | KeyboardEvent<SVGPathElement>,
    entry: StorageEntry,
  ) {
    event.preventDefault()
    event.stopPropagation()
    const rect = event.currentTarget.getBoundingClientRect()
    menu?.show({
      x: 'clientX' in event && event.clientX ? event.clientX : rect.left + rect.width / 2,
      y: 'clientY' in event && event.clientY ? event.clientY : rect.top + rect.height / 2,
      items: actions(entry),
      label: `Actions for ${entry.name}`,
      origin: null,
    })
  }
  function slice(
    entry: StorageEntry,
    inner: number,
    outer: number,
    start: number,
    end: number,
    color: string,
    secondary = false,
  ) {
    return (
      <path
        key={`${inner}-${entry.id}`}
        d={ringPath(inner, outer, start, end)}
        fill={color}
        className={`storage-map-slice ${secondary ? 'storage-map-slice-secondary' : ''} ${hovered?.id === entry.id ? 'is-hovered' : ''}`}
        tabIndex={0}
        role="button"
        aria-label={`${entry.name}, ${formatBytes(entry.bytes)}${entry.kind === 'folder' ? ', open folder' : ', select file'}`}
        onMouseEnter={() => setHovered(entry)}
        onMouseLeave={() => setHovered(undefined)}
        onFocus={() => setHovered(entry)}
        onBlur={() => setHovered(undefined)}
        onClick={() => open(entry)}
        onContextMenu={(event) => context(event, entry)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            open(entry)
          } else if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu')
            context(event, entry)
        }}
      >
        <title>
          {entry.name} · {formatBytes(entry.bytes)}
        </title>
      </path>
    )
  }
  return (
    <div className="storage-map" aria-label="Disk usage map">
      <svg viewBox="0 0 400 400" aria-label="Folder sizes. Select a segment to explore it.">
        <circle cx="200" cy="200" r="148" fill="none" stroke="var(--border)" strokeWidth="105" />
        {segments.map((segment) => (
          <g key={segment.entry.id}>
            {slice(segment.entry, 96, 146, segment.start, segment.end, segment.color)}
            {slice(segment.entry, 149, 190, segment.start, segment.end, segment.color, true)}
            {segment.children.map((child) =>
              slice(child.entry, 149, 190, child.start, child.end, segment.color, true),
            )}
          </g>
        ))}
      </svg>
      <button
        type="button"
        className="storage-map-center"
        disabled={!parent}
        onClick={() => parent && open(parent)}
        title={parent ? `Back to ${parent.name}` : folder.entry.path}
        aria-label={parent ? `Back to ${parent.name}` : folder.entry.name}
      >
        <span className="storage-map-eyebrow">
          {hovered ? (hovered.kind === 'folder' ? 'Folder' : 'File') : 'Scanned size'}
        </span>
        <strong>{formatBytes(active.bytes)}</strong>
        <span className="storage-map-name">{active.name}</span>
        <span className="storage-map-back">
          {parent ? '↑ Go up' : `${folder.entry.files.toLocaleString()} files`}
        </span>
      </button>
    </div>
  )
}
