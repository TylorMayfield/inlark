import { invoke } from '@tauri-apps/api/core'
import { Mail, Plus, RefreshCw, Trash2, X } from '@inlark/ui/icons'
import { useEffect, useRef, useState } from 'react'
import { SenderCleanupDialog, type useSenderCleanup } from './SenderCleanup'

type Entry = {
  source: {
    listId: string
    label: string
    seenAt: number
    host: string | null
    sender?: string | null
    senderName?: string | null
    samples?: { subject: string; at: number }[]
  }
  outcome: 'found' | 'uncertain' | 'accepted' | 'rejected'
}
type Snapshot = { scannedAt: number | null; lists: Entry[] }
const SCAN_SIZE = '1,000'
const button =
  'rounded-md border border-border-strong px-3 py-1.5 text-xs font-medium hover:bg-hover focus-visible:outline-2 disabled:opacity-40'
const shortDate = (at: number) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(at * 1000))
const message = (error: unknown, fallback: string) =>
  typeof error === 'string' && error.length < 240 ? error : fallback
// Many senders use machine-generated list ids; prefer a human name over those.
const readable = (value: string) => value.length <= 40 && !/[0-9a-f]{16,}/i.test(value)
const titleOf = ({ source }: Entry) =>
  source.senderName ||
  (source.label !== source.listId && readable(source.label) ? source.label : '') ||
  source.sender ||
  source.listId
const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`

export function ActiveSubscriptions({
  accountId,
  accountName = 'this account',
  cleanup,
  close,
}: {
  accountId?: string
  accountName?: string
  cleanup?: ReturnType<typeof useSenderCleanup>
  close: () => void
}) {
  const [ruleFor, setRuleFor] = useState<string | null>(null)
  const [showRules, setShowRules] = useState(true)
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
  // Only lists with a verified one-click unsubscribe are shown; older snapshots may hold others.
  const easy = snapshot?.lists.filter(({ source }) => source.host) ?? []
  const needle = query.trim().toLowerCase()
  const visible = easy.filter((entry) =>
    [titleOf(entry), entry.source.label, entry.source.listId, entry.source.sender ?? '']
      .join(' ')
      .toLowerCase()
      .includes(needle),
  )
  const rules = cleanup?.rules ?? null
  const ruleBySender = new Map((rules ?? []).map((rule) => [rule.sender, rule]))
  const draft = ruleFor !== null
  return (
    <section
      aria-label="Active subscriptions"
      className="flex min-h-0 flex-1 flex-col overflow-auto"
    >
      <header className="flex flex-wrap items-center gap-3 border-b border-border-strong px-5 py-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold">Subscriptions</h2>
          <p className="mt-0.5 text-xs text-muted">
            {snapshot?.scannedAt
              ? `${easy.length} ${easy.length === 1 ? 'list' : 'lists'} you can leave in one click · scanned ${shortDate(snapshot.scannedAt)}`
              : `Finds lists you can leave in one click in your latest ${SCAN_SIZE} messages.`}
          </p>
        </div>
        {accountId && (
          <button
            type="button"
            className={button + ' inline-flex items-center gap-1.5'}
            disabled={busy}
            onClick={() => void run('gmail_subscriptions_scan')}
          >
            <RefreshCw size={14} aria-hidden className={busy ? 'animate-spin' : undefined} />{' '}
            {busy ? `Scanning ${SCAN_SIZE} messages…` : 'Scan mail'}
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
          {cleanup && (
            <div className="border-b border-border-strong px-5 py-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-baseline gap-2 text-left focus-visible:outline-2"
                  aria-expanded={showRules}
                  onClick={() => setShowRules((open) => !open)}
                >
                  <h3 className="text-sm font-semibold">Cleanup rules</h3>
                  <span className="truncate text-xs text-muted">
                    {rules === null
                      ? 'Loading…'
                      : rules.length
                        ? `${rules.length} active · move older mail to Trash`
                        : 'None yet · move older mail from a sender to Trash'}
                  </span>
                </button>
                <button
                  type="button"
                  className={button + ' inline-flex items-center gap-1'}
                  disabled={cleanup.busy || rules === null}
                  onClick={() => setRuleFor('')}
                >
                  <Plus size={13} aria-hidden /> New rule
                </button>
              </div>
              {showRules && !!rules?.length && (
                <ul className="mt-2 divide-y divide-border rounded-md border border-border">
                  {rules.map((rule) => (
                    <li key={rule.sender} className="flex items-center gap-3 px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm" title={rule.sender}>
                          {rule.sender}
                        </p>
                        <p className="text-xs text-muted">
                          Trash after {days(rule.days)}
                          {rule.keepUnread ? ' · keeps unread' : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        className="rounded-md p-1.5 text-muted hover:bg-hover hover:text-strong focus-visible:outline-2 disabled:opacity-40"
                        aria-label={`Remove rule for ${rule.sender}`}
                        disabled={cleanup.busy}
                        onClick={() =>
                          void cleanup.modify('gmail_cleanup_remove', { sender: rule.sender })
                        }
                      >
                        <Trash2 size={14} aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {cleanup.error && (
                <p role="alert" className="mt-2 text-xs text-muted">
                  {cleanup.error}
                </p>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3 px-5 py-3">
            <input
              type="search"
              aria-label="Find a mailing list"
              placeholder="Find a sender or list"
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
              className="min-w-36 max-w-72 flex-1 rounded-md border border-border-strong bg-raised px-3 py-1.5 text-sm focus-visible:outline-2"
            />
          </div>
          {visible.length === 0 && (
            <p role="status" className="px-5 py-4 text-sm text-muted">
              {busy
                ? 'Checking mailing lists…'
                : !snapshot
                  ? error
                    ? 'Scan mail to try again.'
                    : 'Loading mailing lists…'
                  : needle
                    ? 'No matching lists.'
                    : 'No one-click lists found yet. Scan mail to look again.'}
            </p>
          )}
          <ul className="divide-y divide-border border-t border-border px-5">
            {visible.map((entry) => {
              const { source, outcome } = entry
              const host = source.host
              const allowed = host && (outcome === 'found' || outcome === 'rejected')
              const rule = source.sender ? ruleBySender.get(source.sender) : undefined
              const title = titleOf(entry)
              const samples = source.samples ?? []
              return (
                <li key={source.listId} className="py-3.5">
                  <div className="flex flex-wrap items-start gap-3">
                    <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                      <Mail size={15} aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold" title={title}>
                        {title}
                      </p>
                      <p
                        className="truncate text-xs text-muted"
                        title={source.sender ?? source.listId}
                      >
                        {source.sender ?? source.listId} · last seen {shortDate(source.seenAt)}
                      </p>
                      {samples.length > 0 && (
                        <ul aria-label={`Recent emails from ${title}`} className="mt-2 grid gap-1">
                          {samples.map((sample) => (
                            <li
                              key={sample.at + sample.subject}
                              className="flex items-baseline gap-3 text-xs"
                            >
                              <span
                                className="min-w-0 flex-1 truncate text-secondary"
                                title={sample.subject}
                              >
                                {sample.subject}
                              </span>
                              <span className="shrink-0 tabular-nums text-muted">
                                {shortDate(sample.at)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {outcome !== 'found' && (
                        <p className="mt-2 text-xs text-muted">
                          {outcome === 'accepted'
                            ? 'Unsubscribe request accepted.'
                            : outcome === 'uncertain'
                              ? 'Unsubscribe request not confirmed.'
                              : 'Unsubscribe request rejected.'}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {cleanup && source.sender && (
                        <button
                          type="button"
                          className={button}
                          disabled={busy || cleanup.busy || rules === null}
                          aria-label={
                            rule
                              ? `Cleanup rule active for ${title}`
                              : `Clean up mail from ${title}`
                          }
                          title={
                            rule
                              ? `Trash after ${days(rule.days)}. Manage it under Cleanup rules.`
                              : 'Move older mail from this sender to Trash'
                          }
                          onClick={() => !rule && setRuleFor(source.sender ?? '')}
                        >
                          {rule ? `Cleanup · ${rule.days}d` : 'Clean up'}
                        </button>
                      )}
                      {allowed && (
                        <button
                          className={button}
                          type="button"
                          aria-label={'Unsubscribe from ' + title}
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
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      )}
      {cleanup && draft && (
        <SenderCleanupDialog
          key={ruleFor}
          cleanup={cleanup}
          initialSender={ruleFor ?? ''}
          accountName={accountName}
          close={() => setRuleFor(null)}
        />
      )}
    </section>
  )
}
