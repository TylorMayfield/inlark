import { X } from '@inlark/ui/icons'
import { canCheckSent } from '../../scheduled-mail'
import type { OutboxState, ScheduledEntry } from '../contracts'
import { button, muted } from '../controls'
import { addresses } from '../formatting'

const outboxLabels: Record<OutboxState, string> = {
  queued: 'Scheduled',
  sending: 'Submitting',
  submitted: 'Accepted by Gmail',
  rejected: 'Rejected by Gmail',
  uncertain: 'Unconfirmed · check Sent before trying again',
  cancelled: 'Cancelled · not sent',
}

export function ScheduledOutbox({
  entries,
  cancel,
  remove,
  reconcile,
  busy,
  ready,
  error,
  close,
  embedded,
}: {
  entries: ScheduledEntry[]
  cancel: (id: string) => void
  remove: (id: string) => void
  reconcile: (id: string) => void
  busy: boolean
  ready: boolean
  error: string
  close?: () => void
  embedded?: boolean
}) {
  return (
    <section aria-label="Scheduled mail" className="flex min-h-0 flex-1 flex-col overflow-auto p-4">
      <header className="mb-4 flex items-start justify-between gap-2">
        <div>
          {!embedded && <h2 className="text-lg font-semibold">Scheduled</h2>}
          <p className={muted + ' mt-1'}>
            Saved on this device. Overdue messages send after Gmail reconnects.
          </p>
        </div>
        {close && (
          <button type="button" aria-label="Close Scheduled" className={button} onClick={close}>
            <X size={15} aria-hidden />
          </button>
        )}
      </header>
      {error && (
        <p role="alert" className="mb-3 text-sm text-muted">
          {error}
        </p>
      )}
      {!ready && !error && (
        <p role="status" className={muted}>
          Loading saved schedule…
        </p>
      )}
      {ready && !entries.length && !error && (
        <p className={muted}>
          No scheduled messages. Choose Schedule send when reviewing a new message.
        </p>
      )}
      <ul className="grid gap-2">
        {[...entries]
          .sort((a, b) => a.sendAt - b.sendAt || a.id.localeCompare(b.id))
          .map((entry) => (
            <li key={entry.id} className="rounded-md border border-border-strong px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="break-words text-sm font-semibold">
                    {entry.subject || '(No subject)'}
                  </p>
                  <p className="text-xs text-muted">
                    {new Date(entry.sendAt).toLocaleString()} ·{' '}
                    {entry.confirmedInSent ? 'Confirmed in Gmail Sent' : outboxLabels[entry.state]}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {canCheckSent(entry) && (
                    <button
                      className={button}
                      type="button"
                      disabled={busy}
                      onClick={() => reconcile(entry.id)}
                    >
                      Check Gmail Sent
                    </button>
                  )}
                  {entry.state === 'queued' ? (
                    <button
                      className={button}
                      type="button"
                      disabled={busy}
                      onClick={() => cancel(entry.id)}
                    >
                      Cancel send
                    </button>
                  ) : (
                    entry.state !== 'sending' && (
                      <button
                        className={button}
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          if (
                            entry.state !== 'uncertain' ||
                            window.confirm(
                              'Remove this unconfirmed message from Scheduled? Check Gmail Sent before sending it again.',
                            )
                          )
                            remove(entry.id)
                        }}
                      >
                        Remove
                      </button>
                    )
                  )}
                </div>
              </div>
              {entry.state !== 'submitted' && (
                <details className="mt-2 break-words text-xs text-muted">
                  <summary className="cursor-pointer">Message details</summary>
                  <p className="mt-2">To: {addresses(entry.recipients.to)}</p>
                  {!!entry.recipients.cc.length && <p>Cc: {addresses(entry.recipients.cc)}</p>}
                  {!!entry.recipients.bcc.length && <p>Bcc: {addresses(entry.recipients.bcc)}</p>}
                  <p className="mt-2 whitespace-pre-wrap">{entry.body}</p>
                </details>
              )}
            </li>
          ))}
      </ul>
    </section>
  )
}
