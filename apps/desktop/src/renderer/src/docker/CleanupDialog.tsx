import { Modal } from '@inlark/ui'
import { useRef, useState, type RefObject } from 'react'
import { Trash2 } from '@inlark/ui/icons'
import type { CleanupItem, ResourceKind } from './contracts'
import { dockerButton } from './ResourceList'

export type CleanupReview = {
  context: string
  items: CleanupItem[]
  cleanup: boolean
  opener: HTMLButtonElement
}
const labels: Record<ResourceKind, string> = {
  container: 'Stopped containers',
  image: 'Unused images',
  volume: 'Unused volumes',
}

export function CleanupDialog({
  review,
  fallbackFocus,
  busy,
  close,
  confirm,
}: {
  review: CleanupReview
  fallbackFocus: RefObject<HTMLDivElement | null>
  busy: boolean
  close: () => void
  confirm: (items: CleanupItem[]) => void
}) {
  const [selected, setSelected] = useState<ResourceKind[]>(['container', 'image'])
  const [acknowledged, setAcknowledged] = useState(false)
  const cancel = useRef<HTMLButtonElement>(null)
  const items = review.cleanup
    ? review.items.filter((item) => selected.includes(item.kind))
    : review.items
  const volumes = items.some((item) => item.kind === 'volume')
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
      initialFocus={cancel}
      finalFocus={() =>
        !review.opener.disabled && review.opener.isConnected ? review.opener : fallbackFocus.current
      }
      title={review.cleanup ? 'Clean up Docker' : `Delete ${items[0]?.kind}?`}
      description={`Review items in ${review.context}. Deletion is permanent.`}
      className="w-[min(520px,_calc(100vw_-_40px))]"
    >
      {review.cleanup && (
        <fieldset disabled={busy} className="mb-4 grid gap-2">
          <legend className="sr-only">Choose what to clean up</legend>
          {(['container', 'image', 'volume'] as const).map((kind) => {
            const count = review.items.filter((item) => item.kind === kind).length
            return (
              <label
                key={kind}
                className={`flex items-center gap-3 rounded-md px-2 py-2 text-[12px] hover:bg-hover ${!count ? 'text-faint' : 'text-secondary'}`}
              >
                <input
                  type="checkbox"
                  className="size-3.5 accent-primary-solid"
                  checked={selected.includes(kind) && count > 0}
                  disabled={!count}
                  onChange={(event) => {
                    setAcknowledged(false)
                    setSelected(
                      event.target.checked
                        ? [...selected, kind]
                        : selected.filter((item) => item !== kind),
                    )
                  }}
                />
                <span className="flex-1">{labels[kind]}</span>
                <span className="tabular-nums text-muted">{count}</span>
              </label>
            )
          })}
        </fieldset>
      )}
      <div
        className="max-h-52 overflow-auto rounded-md border border-border-strong bg-background"
        aria-label="Items to delete"
      >
        {!items.length ? (
          <p className="p-4 text-[12px] text-muted">Choose a category to review its items.</p>
        ) : (
          items.map((item) => (
            <div
              key={`${item.kind}:${item.id}`}
              className="flex items-start justify-between gap-3 border-t border-border px-3 py-2.5 first:border-t-0"
            >
              <div className="min-w-0">
                <p className="break-all text-[12px] font-medium text-strong">{item.name}</p>
                <p className="mt-1 break-all text-[11px] text-muted">
                  {item.kind} · {item.detail}
                </p>
                {item.kind === 'image' && (
                  <p className="mt-1 font-mono text-[10px] text-faint">{item.id.slice(7, 19)}</p>
                )}
              </div>
            </div>
          ))
        )}
      </div>
      <p className="mt-4 text-[12px] leading-relaxed text-muted">
        Deleting a container removes its writable files and logs. Its volumes stay on disk. Images
        can be downloaded again.
      </p>
      {volumes && (
        <label className="mt-4 flex items-start gap-2.5 rounded-md border border-danger/30 bg-danger/5 p-3 text-[12px] leading-relaxed text-secondary">
          <input
            type="checkbox"
            className="mt-1 shrink-0 accent-primary-solid"
            checked={acknowledged}
            disabled={busy}
            onChange={(event) => setAcknowledged(event.target.checked)}
          />
          <span>
            I understand that deleting these volumes permanently erases their stored data, including
            any databases or files.
          </span>
        </label>
      )}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button ref={cancel} type="button" className={dockerButton} disabled={busy} onClick={close}>
          Cancel
        </button>
        <button
          type="button"
          className={dockerButton + ' border-danger/40 bg-danger/10 text-danger hover:bg-danger/15'}
          disabled={busy || !items.length || (volumes && !acknowledged)}
          onClick={() => confirm(items)}
        >
          <Trash2 size={13} aria-hidden />
          {busy ? 'Deleting…' : `Delete ${items.length} item${items.length === 1 ? '' : 's'}`}
        </button>
      </div>
    </Modal>
  )
}
