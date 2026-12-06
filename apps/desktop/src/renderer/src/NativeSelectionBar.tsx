import { Checkbox } from '@inlark/ui'
import { Archive, Mail, MailOpen, Star, Trash2, X } from '@inlark/ui/icons'
import type { BulkMailAction } from './native-mail-selection'

export function NativeSelectionBar({
  count,
  total,
  busy,
  writable,
  canArchive,
  canTrash,
  readAction,
  starAction,
  toggleAll,
  clear,
  run,
}: {
  count: number
  total: number
  busy: boolean
  writable: boolean
  canArchive: boolean
  canTrash: boolean
  readAction: 'read' | 'unread'
  starAction: 'star' | 'unstar'
  toggleAll: () => void
  clear: () => void
  run: (action: BulkMailAction) => void
}) {
  const ReadIcon = readAction === 'read' ? MailOpen : Mail
  const actions = [
    ...(canArchive
      ? [{ action: 'archive' as const, label: 'Archive selected', Icon: Archive }]
      : []),
    {
      action: readAction,
      label: readAction === 'read' ? 'Mark selected as read' : 'Mark selected as unread',
      Icon: ReadIcon,
    },
    {
      action: starAction,
      label: starAction === 'star' ? 'Star selected' : 'Remove stars from selected',
      Icon: Star,
    },
    ...(canTrash
      ? [{ action: 'trash' as const, label: 'Move selected to Trash', Icon: Trash2 }]
      : []),
  ]
  return (
    <div
      role="group"
      aria-label="Conversation selection"
      className="flex min-h-11 shrink-0 flex-wrap items-center gap-2 border-b border-border-strong/70 px-4 py-1.5"
    >
      <span className="grid min-h-7 w-4 place-items-center">
        <Checkbox
          aria-label={count === total && total > 0 ? 'Deselect page' : 'Select page'}
          checked={total > 0 && count === total}
          indeterminate={count > 0 && count < total}
          disabled={busy || total === 0}
          onCheckedChange={toggleAll}
        />
      </span>
      <span className="mr-auto text-[11px] tabular-nums text-muted" aria-live="polite">
        {count ? `${count} selected` : 'Select conversations'}
      </span>
      {count > 0 ? (
        <>
          {writable ? (
            actions.map(({ action, label, Icon }) => (
              <button
                key={action}
                type="button"
                title={label}
                aria-label={label}
                disabled={busy}
                className={`grid size-7 place-items-center rounded-md text-muted hover:bg-hover hover:text-strong focus-visible:outline-2 disabled:opacity-40 ${action === 'trash' ? 'hover:text-danger' : ''}`}
                onClick={() => run(action)}
              >
                <Icon
                  size={15}
                  aria-hidden
                  className={action === 'unstar' ? 'fill-current text-star' : undefined}
                />
              </button>
            ))
          ) : (
            <span className="text-[11px] text-muted">Read-only account</span>
          )}
          <span className="mx-0.5 h-4 border-l border-border-strong" aria-hidden />
          <button
            type="button"
            title="Clear selection · Esc"
            aria-label="Clear selection"
            disabled={busy}
            className="grid size-7 place-items-center rounded-md text-muted hover:bg-hover hover:text-strong focus-visible:outline-2 disabled:opacity-40"
            onClick={clear}
          >
            <X size={14} aria-hidden />
          </button>
        </>
      ) : null}
    </div>
  )
}
