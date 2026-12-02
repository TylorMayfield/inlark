import { invoke } from '@tauri-apps/api/core'
import { Mail, RefreshCw, X } from '@inlark/ui/icons'
import { useEffect, useRef, useState } from 'react'

type Entry = {
  source: { listId: string; label: string; seenAt: number; host: string | null }
  outcome: 'found' | 'uncertain' | 'accepted' | 'rejected'
}
type Snapshot = { scannedAt: number | null; lists: Entry[] }
const button =
  'rounded-md border border-border-strong px-3 py-1.5 text-xs font-medium hover:bg-hover focus-visible:outline-2 disabled:opacity-40'
const shortDate = (at: number) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(at * 1000))
const message = (error: unknown, fallback: string) =>
  typeof error === 'string' && error.length < 240 ? error : fallback

export function ActiveSubscriptions({
  accountId,
  close,
}: {
  accountId?: string
  close: () => void
}) {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const task = useRef(false)
  const live = useRef(0)
  useEffect(() => {
    if (!accountId) return
    const generation = ++live.current
    void invoke<Snapshot>('gmail_subscriptions_list', { accountId }).then(
      (next) => {
        if (generation === live.current) setSnapshot(next)
      },
      (err) => {
        if (generation === live.current) setError(message(err, 'Could not load subscriptions.'))
      },
    )
    return () => {
      live.current++
    }
  }, [accountId])

  async function run(command: string, extra: Record<string, string> = {}) {
    if (!accountId || task.current) return
    task.current = true
    const generation = ++live.current
    setBusy(true)
    setError('')
    try {
      const next = await invoke<Snapshot>(command, { accountId, ...extra })
      if (generation === live.current) {
        setSnapshot(next)
      }
    } catch (err) {
      if (generation === live.current) {
        setError(message(err, 'Could not update subscriptions.'))
        // A late write failure must not leave a stale enabled button in the UI.
        if (command === 'gmail_subscriptions_unsubscribe') {
          try {
            const fresh = await invoke<Snapshot>('gmail_subscriptions_list', { accountId })
            if (generation === live.current) setSnapshot(fresh)
          } catch {
            if (generation === live.current) setSnapshot(undefined)
          }
        }
      }
    } finally {
      task.current = false
      if (generation === live.current) setBusy(false)
    }
  }
  const visible =
    snapshot?.lists.filter(({ source }) =>
      (source.label + ' ' + source.listId).toLowerCase().includes(query.trim().toLowerCase()),
    ) ?? []
  return (
    <section
      aria-label="Active subscriptions"
      className="flex min-h-0 flex-1 flex-col overflow-auto"
    >
      <header className="flex flex-wrap items-start gap-3 border-b border-border-strong px-5 py-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold">Active Subscriptions</h2>
          <p className="mt-1 text-xs text-muted">
            Mailing lists seen in Gmail. Recent messages suggest a subscription; they don’t prove
            it’s still active.
          </p>
        </div>
        {accountId && (
          <button
            type="button"
            className={button + ' inline-flex items-center gap-1.5'}
            disabled={busy}
            onClick={() => void run('gmail_subscriptions_scan')}
          >
            <RefreshCw size={14} aria-hidden /> {busy ? 'Working…' : 'Scan recent mail'}
          </button>
        )}
        <button
          type="button"
          aria-label="Close contacts"
          className="rounded-md p-1.5 text-muted hover:bg-hover focus-visible:outline-2"
          onClick={close}
        >
          <X size={16} aria-hidden />
        </button>
      </header>
      {error && (
        <p role="alert" className="border-b border-border-strong px-5 py-2 text-sm text-muted">
          {error}
        </p>
      )}
      {!accountId ? (
        <p className="px-5 py-8 text-sm text-muted">
          Connect a Gmail account to find mailing lists.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3 px-5 py-3">
            <input
              type="search"
              aria-label="Find a mailing list"
              placeholder="Find a mailing list"
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
              className="min-w-36 max-w-72 flex-1 rounded-md border border-border-strong bg-raised px-3 py-1.5 text-sm focus-visible:outline-2"
            />
            <span className="text-xs text-muted">
              {snapshot?.scannedAt
                ? `Last scan: ${shortDate(snapshot.scannedAt)} · ${snapshot.lists.length} tracked`
                : 'Checks up to 200 of your most recent messages'}
            </span>
          </div>
          {visible.length === 0 && (
            <p role="status" className="px-5 py-4 text-sm text-muted">
              {busy
                ? 'Checking mailing lists…'
                : !snapshot
                  ? error
                    ? 'Scan recent mail to try again.'
                    : 'Loading mailing lists…'
                  : query.trim()
                    ? 'No matching lists.'
                    : 'No mailing lists found. Scan recent mail to start.'}
            </p>
          )}
          <ul className="grid gap-2 px-5 pb-5">
            {visible.map(({ source, outcome }) => {
              const host = source.host
              const allowed = host && (outcome === 'found' || outcome === 'rejected')
              return (
                <li
                  className="rounded-md border border-border-strong bg-surface"
                  key={source.listId}
                >
                  <div className="flex flex-wrap items-center gap-3 p-3">
                    <span className="grid size-8 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                      <Mail size={15} aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold" title={source.label}>
                        {source.label}
                      </p>
                      <p className="truncate text-xs text-muted" title={source.listId}>
                        {source.listId} · Seen {shortDate(source.seenAt)}
                      </p>
                    </div>
                    <span className="text-xs text-muted">
                      {outcome === 'accepted'
                        ? 'Request accepted'
                        : outcome === 'uncertain'
                          ? 'Request not confirmed'
                          : outcome === 'rejected'
                            ? 'Request rejected'
                            : source.host
                              ? 'Verified one-click · ' + source.host
                              : 'No verified one-click'}
                    </span>
                    {allowed && (
                      <button
                        className={button}
                        type="button"
                        aria-label={'Unsubscribe from ' + source.label}
                        disabled={busy}
                        title={'Send the unsubscribe request to ' + host}
                        onClick={() =>
                          void run('gmail_subscriptions_unsubscribe', {
                            listId: source.listId,
                            expectedHost: host,
                          })
                        }
                      >
                        Unsubscribe
                      </button>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </section>
  )
}
