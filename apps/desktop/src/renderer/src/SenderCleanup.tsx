import { Button, Modal, Notice } from '@inlark/ui'
import { ArrowLeft, Plus, Star, Trash2 } from '@inlark/ui/icons'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useSenderCleanup } from './use-sender-cleanup'
export { useSenderCleanup } from './use-sender-cleanup'

const btn =
  'rounded-md border border-border-strong bg-surface px-3 py-1.5 text-xs font-medium hover:bg-hover focus-visible:outline-2 disabled:opacity-45'
const field =
  'w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm text-foreground focus-visible:outline-2'

type Cleanup = ReturnType<typeof useSenderCleanup>

export function SenderCleanupDialog({
  cleanup,
  initialSender = '',
  accountName,
  close,
  onSaved,
  manage,
}: {
  cleanup: Cleanup
  initialSender?: string
  accountName: string
  close: () => void
  onSaved?: (sender: string) => void
  manage?: () => void
}) {
  const [sender, setSender] = useState(initialSender)
  const [days, setDays] = useState('3')
  const [keepUnread, setKeepUnread] = useState(true)
  const existing = cleanup.rules?.find((rule) => rule.sender === sender.trim().toLowerCase())
  const validDays = Number.isInteger(Number(days)) && Number(days) >= 1 && Number(days) <= 365
  const saving = useRef(false)
  const rulesLoaded = cleanup.rules !== null

  useEffect(() => {
    if (rulesLoaded) cleanup.clearFeedback()
  }, [rulesLoaded, cleanup.clearFeedback])

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving.current || existing || !validDays) return
    saving.current = true
    try {
      if (await cleanup.modify('gmail_cleanup_add', { sender, days: Number(days), keepUnread })) {
        onSaved?.(sender.trim())
        close()
      }
    } finally {
      saving.current = false
    }
  }

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open && !cleanup.busy) close()
      }}
      title="Create sender cleanup rule"
      description={`Automatically clear older mail for ${accountName}.`}
    >
      <form className="grid gap-4" onSubmit={(event) => void add(event)} aria-busy={cleanup.busy}>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_8em]">
          <label className="grid gap-1.5 text-xs font-medium">
            Sender email
            <input
              className={field}
              type="email"
              maxLength={254}
              placeholder="sender@example.com"
              value={sender}
              required
              disabled={cleanup.busy}
              onChange={(event) => setSender(event.target.value)}
            />
          </label>
          <label className="grid gap-1.5 text-xs font-medium">
            After (days)
            <input
              className={field}
              type="number"
              min={1}
              max={365}
              step={1}
              value={days}
              required
              disabled={cleanup.busy}
              onChange={(event) => setDays(event.target.value)}
            />
          </label>
        </div>
        <label className="flex items-center gap-2 text-xs text-muted">
          <input
            type="checkbox"
            className="size-4! min-w-0! shrink-0"
            checked={keepUnread}
            disabled={cleanup.busy}
            onChange={(event) => setKeepUnread(event.target.checked)}
          />
          Keep unread messages
        </label>
        <div className="grid gap-2 rounded-lg border border-border bg-background p-3 text-xs leading-relaxed text-muted">
          <p className="text-foreground">
            Move {keepUnread ? 'read messages' : 'messages'} from{' '}
            <strong className="break-all font-medium">
              {sender.trim() || 'this exact address'}
            </strong>{' '}
            to Trash {validDays ? days : '…'} {Number(days) === 1 ? 'day' : 'days'} after arrival.
          </p>
          <p className="flex items-center gap-1.5">
            <Star size={13} aria-hidden /> Starred messages are always kept.
          </p>
          <p>
            Includes existing and new Inbox messages. Cleanup runs while inlark is open and Gmail is
            connected. Messages stay recoverable in Gmail Trash until Gmail deletes them; restored
            messages are kept.
          </p>
        </div>
        {existing && (
          <div role="status" className="rounded-md border border-border p-3 text-xs text-muted">
            A rule already exists for this sender: Trash after {existing.days}{' '}
            {existing.days === 1 ? 'day' : 'days'}.
            {manage && (
              <button type="button" className="ml-1 underline" onClick={manage}>
                Manage rules
              </button>
            )}
          </div>
        )}
        {cleanup.rules === null && !cleanup.error && (
          <p role="status" className="text-xs text-muted">
            Loading saved rules…
          </p>
        )}
        {cleanup.error && (
          <Notice
            action={
              cleanup.rules === null
                ? { label: 'Try again', run: () => void cleanup.refetch() }
                : undefined
            }
          >
            {cleanup.error}
          </Notice>
        )}
        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <button type="button" className={btn} disabled={cleanup.busy} onClick={close}>
            Cancel
          </button>
          <button
            type="submit"
            disabled={cleanup.busy || cleanup.rules === null || !!existing || !validDays}
            className={btn + ' bg-selected text-strong'}
          >
            {cleanup.busy ? 'Saving…' : 'Create rule'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function SenderCleanupPanel({
  cleanup,
  accountName,
  accountPicker,
  close,
  embedded = false,
}: {
  cleanup: Cleanup
  accountName: string
  /** Chooses the account whose rules show, when there are several. */
  accountPicker?: ReactNode
  close?: () => void
  embedded?: boolean
}) {
  const [creating, setCreating] = useState(false)
  return (
    <section
      className={embedded ? undefined : 'min-h-0 overflow-auto bg-surface p-5 sm:p-7'}
      aria-label="Sender cleanup settings"
    >
      <div className={embedded ? 'native-settings-cleanup' : 'mx-auto max-w-2xl'}>
        {!embedded && close && (
          <button
            type="button"
            className="mb-6 inline-flex items-center gap-1.5 rounded-md px-1 py-1 text-xs text-muted hover:bg-hover focus-visible:outline-2"
            onClick={close}
          >
            <ArrowLeft size={14} aria-hidden /> Back to mail
          </button>
        )}
        {!embedded && (
          <header className="mb-6">
            <p className="mb-2 text-xs font-medium text-muted">Settings / Mail</p>
            <h2 className="text-2xl font-semibold tracking-tight">Sender cleanup</h2>
            <p className="mt-2 text-sm text-muted">
              Automatically move older mail from specific senders to Trash.
            </p>
            <p className="mt-1 break-all text-xs text-muted">Rules for {accountName}</p>
          </header>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {embedded ? (
            <p className="native-settings-footnote flex-1">
              Move older mail from chosen senders to Trash.
              {!accountPicker && (
                <>
                  {' '}
                  Rules for <span className="break-all">{accountName}</span>.
                </>
              )}
            </p>
          ) : (
            <h3 className="text-sm font-semibold">
              Sender rules {cleanup.rules ? `· ${cleanup.rules.length}` : ''}
            </h3>
          )}
          <div className="flex gap-2">
            {accountPicker}
            {!!cleanup.rules?.length && (
              <Button size="small" disabled={cleanup.busy} onClick={() => void cleanup.run(true)}>
                {cleanup.busy ? 'Working…' : 'Check now'}
              </Button>
            )}
            <Button
              size="small"
              variant="primary"
              disabled={cleanup.busy || cleanup.rules === null}
              onClick={() => setCreating(true)}
            >
              <Plus size={14} aria-hidden /> New rule
            </Button>
          </div>
        </div>
        {cleanup.error && (
          <Notice
            className="mt-2"
            action={
              cleanup.rules === null
                ? { label: 'Try again', run: () => void cleanup.refetch() }
                : undefined
            }
          >
            {cleanup.error}
          </Notice>
        )}
        {cleanup.status && (
          <p role="status" className="mt-2 text-xs text-muted">
            {cleanup.status}
          </p>
        )}
        {cleanup.rules === null ? (
          !cleanup.error && <p className="mt-2 text-xs text-muted">Loading rules…</p>
        ) : cleanup.rules.length === 0 ? (
          <div className={embedded ? 'native-settings-list native-settings-empty' : 'mt-2'}>
            <p className="text-[13px] font-medium text-secondary">No sender rules yet</p>
            <p className="mt-1.5 text-xs leading-relaxed text-muted">
              Create one here or choose Create sender cleanup rule from an email’s options menu.
            </p>
          </div>
        ) : (
          <ul
            className={
              embedded
                ? 'native-settings-list'
                : 'mt-2 divide-y divide-border rounded-lg border border-border'
            }
          >
            {cleanup.rules.map((rule) => (
              <li
                key={rule.sender}
                className={
                  embedded
                    ? 'native-settings-row'
                    : 'flex items-center justify-between gap-3 px-3 py-2.5'
                }
              >
                <div className="min-w-0">
                  <p className={embedded ? 'native-settings-row-title' : 'break-all text-sm'}>
                    {rule.sender}
                  </p>
                  <p className="text-xs text-muted">
                    Trash after {rule.days} {rule.days === 1 ? 'day' : 'days'}
                    {rule.keepUnread ? ' · Keep unread' : ''}
                  </p>
                </div>
                <button
                  type="button"
                  className={btn + ' inline-flex shrink-0 items-center gap-1'}
                  aria-label={`Remove rule for ${rule.sender}`}
                  disabled={cleanup.busy}
                  onClick={() =>
                    void cleanup.modify('gmail_cleanup_remove', { sender: rule.sender })
                  }
                >
                  <Trash2 size={13} aria-hidden /> Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        <p
          className={
            embedded ? 'native-settings-footnote' : 'mt-4 text-xs leading-relaxed text-muted'
          }
        >
          Rules apply to existing and new Inbox messages. Starred messages are always kept. Cleanup
          runs while inlark is open and Gmail is connected.
        </p>
      </div>
      {creating && (
        <SenderCleanupDialog
          cleanup={cleanup}
          accountName={accountName}
          close={() => setCreating(false)}
        />
      )}
    </section>
  )
}
