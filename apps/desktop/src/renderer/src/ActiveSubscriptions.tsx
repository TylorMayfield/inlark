import { invoke } from '@tauri-apps/api/core'
import { IconButton, Notice } from '@inlark/ui'
import { ChevronRight, MailMinus, Plus, RefreshCw, Trash2, X } from '@inlark/ui/icons'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ScreenHeader } from './ScreenHeader'
import { avatarColors } from './NativeMessageRow'
import './native-message-row.css'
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
const shortDay = (at: number) =>
  new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(at * 1000))
const initialsOf = (title: string) =>
  title
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('')
const hueOf = (title: string) =>
  [...title].reduce((hue, char) => (hue + char.charCodeAt(0)) % avatarColors.length, 0)
const rowClass =
  'native-mail-row relative flex items-center border-b border-border/60 even:bg-raised/15 last:border-b-0 hover:bg-hover'
const iconButton =
  'grid size-7 min-h-7 place-items-center rounded p-0 text-muted hover:bg-hover hover:text-strong focus-visible:outline-2 aria-disabled:cursor-wait aria-disabled:opacity-40'
const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`

export function ActiveSubscriptions({
  accountId,
  accountName = 'this account',
  accountPicker,
  cleanup,
  close,
  views,
}: {
  accountId?: string
  accountName?: string
  /** Chooses the account whose lists show, when there are several. */
  accountPicker?: ReactNode
  cleanup?: ReturnType<typeof useSenderCleanup>
  close: () => void
  /** The contacts directory's view switch, placed under the header. */
  views?: ReactNode
}) {
  const [ruleFor, setRuleFor] = useState<string | null>(null)
  const [showRules, setShowRules] = useState(true)
  const [open, setOpen] = useState<string | null>(null)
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
  return (
    <section
      aria-label="Active subscriptions"
      className="flex min-h-0 flex-1 flex-col overflow-auto"
    >
      <ScreenHeader
        title="Subscriptions"
        subtitle={
          snapshot?.scannedAt
            ? `${easy.length} ${easy.length === 1 ? 'list' : 'lists'} you can leave in one click · scanned ${shortDate(snapshot.scannedAt)}`
            : `Finds lists you can leave in one click in your latest ${SCAN_SIZE} messages.`
        }
        className="flex-wrap items-center"
        bordered={!views}
      >
        {accountId && (
          <button
            type="button"
            className={button + ' inline-flex items-center gap-1.5'}
            disabled={busy}
            onClick={() => void run('gmail_subscriptions_scan')}
          >
            <RefreshCw size={13} aria-hidden className={busy ? 'animate-spin' : undefined} />{' '}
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
      </ScreenHeader>
      {views}
      {error && <Notice layout="bar">{error}</Notice>}
      {!accountId ? (
        <p className="px-4 py-8 text-sm text-muted">
          Connect a Gmail account to find mailing lists.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
            <input
              type="search"
              aria-label="Find a mailing list"
              placeholder="Find a sender or list"
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
              className="w-full max-w-72 rounded-md border border-border-strong bg-raised px-3 py-1.5 text-xs focus-visible:outline-2"
            />
            {accountPicker}
          </div>
          {visible.length === 0 && (
            <p role="status" className="px-4 py-4 text-xs text-muted">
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
          <ul className="border-t border-border/60">
            {visible.map((entry) => {
              const { source, outcome } = entry
              const host = source.host
              const allowed = host && (outcome === 'found' || outcome === 'rejected')
              const rule = source.sender ? ruleBySender.get(source.sender) : undefined
              const title = titleOf(entry)
              const samples = source.samples ?? []
              const expanded = open === source.listId
              const preview = samples
                .slice(0, 2)
                .map((sample) => sample.subject)
                .join(' · ')
              return (
                <li key={source.listId} className="border-b border-border/60 last:border-b-0">
                  <div
                    className={rowClass}
                    style={{ '--native-mail-actions-space': '230px' } as React.CSSProperties}
                  >
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-label={`${expanded ? 'Hide' : 'Show'} recent emails from ${title}`}
                      title={source.sender ?? source.listId}
                      onClick={() => setOpen(expanded ? null : source.listId)}
                      className="native-mail-open grid min-h-[39px] min-w-0 flex-1 grid-cols-[14px_20px_clamp(90px,22cqw,180px)_minmax(0,1fr)_auto] items-center gap-2.5 py-1 pr-4 pl-3 text-left text-[12px] focus-visible:outline-2 focus-visible:-outline-offset-2"
                    >
                      <ChevronRight
                        size={12}
                        aria-hidden
                        className={
                          'text-muted transition-transform ' + (expanded ? 'rotate-90' : '')
                        }
                      />
                      <span
                        aria-hidden
                        className={
                          'grid size-5 place-items-center rounded-md text-[8px] font-semibold ring-1 ring-inset ring-white/5 ' +
                          avatarColors[hueOf(title)]
                        }
                      >
                        {initialsOf(title) || '?'}
                      </span>
                      <span className="truncate text-foreground">{title}</span>
                      <span className="flex min-w-0 items-baseline gap-2 overflow-hidden whitespace-nowrap">
                        {outcome !== 'found' && (
                          <span className="shrink-0 rounded bg-raised px-1.5 text-[10px] text-muted">
                            {outcome === 'accepted'
                              ? 'Request sent'
                              : outcome === 'uncertain'
                                ? 'Not confirmed'
                                : 'Rejected'}
                          </span>
                        )}
                        {rule && (
                          <span className="shrink-0 rounded bg-raised px-1.5 text-[10px] text-muted">
                            Cleanup · {rule.days}d
                          </span>
                        )}
                        <span className="min-w-0 truncate text-muted">{preview}</span>
                      </span>
                      <span className="native-mail-meta flex shrink-0 items-center justify-end text-[10px] tabular-nums text-muted">
                        <span className="w-12 shrink-0 text-right">{shortDay(source.seenAt)}</span>
                      </span>
                    </button>
                    {(allowed || (cleanup && source.sender && !rule)) && (
                      <div
                        className="native-mail-actions absolute right-3 top-1/2 flex -translate-y-1/2 items-center gap-0.5 rounded-md border border-border-strong bg-raised p-0.5 shadow-sm"
                        role="group"
                        aria-label={`Actions for ${title}`}
                      >
                        {cleanup && source.sender && !rule && (
                          <button
                            type="button"
                            className="flex h-7 shrink-0 items-center justify-center gap-1.5 rounded px-2 text-[11px] font-medium text-secondary hover:bg-hover hover:text-strong focus-visible:outline-2 disabled:opacity-40"
                            aria-label={`Clean up mail from ${title}`}
                            title="Move older mail from this sender to Trash"
                            disabled={busy || cleanup.busy || rules === null}
                            onClick={() => setRuleFor(source.sender ?? '')}
                          >
                            <Trash2 size={13} aria-hidden /> Clean up
                          </button>
                        )}
                        {allowed && (
                          <button
                            type="button"
                            data-mail-action="unsubscribe"
                            className="flex h-7 shrink-0 items-center justify-center gap-1.5 rounded px-2 text-[11px] font-medium text-secondary hover:bg-hover hover:text-strong focus-visible:outline-2 disabled:opacity-40"
                            aria-label={'Unsubscribe from ' + title}
                            title={'Send the unsubscribe request to ' + host}
                            disabled={busy}
                            onClick={() =>
                              void run('gmail_subscriptions_unsubscribe', {
                                listId: source.listId,
                                expectedHost: host,
                              })
                            }
                          >
                            <MailMinus size={13} aria-hidden /> Unsubscribe
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  {expanded && (
                    <ul
                      aria-label={`Recent emails from ${title}`}
                      className="border-t border-border/60 bg-raised/20 py-1 pr-4 pl-[58px]"
                    >
                      <li className="truncate py-1 text-[11px] text-muted">
                        {source.sender ?? source.listId}
                      </li>
                      {samples.map((sample) => (
                        <li
                          key={sample.at + sample.subject}
                          className="flex items-baseline gap-3 py-1 text-[12px]"
                        >
                          <span
                            className="min-w-0 flex-1 truncate text-foreground"
                            title={sample.subject}
                          >
                            {sample.subject}
                          </span>
                          <span className="w-12 shrink-0 text-right text-[10px] tabular-nums text-muted">
                            {shortDay(sample.at)}
                          </span>
                        </li>
                      ))}
                      {samples.length === 0 && (
                        <li className="py-1 text-[11px] text-muted">
                          No subjects saved yet. Scan again.
                        </li>
                      )}
                    </ul>
                  )}
                </li>
              )
            })}
          </ul>
          {cleanup && (
            <div className="mt-auto border-t border-border-strong">
              <div className="flex items-center gap-2 px-4 py-2.5">
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-baseline gap-2 text-left focus-visible:outline-2"
                  aria-expanded={showRules}
                  onClick={() => setShowRules((v) => !v)}
                >
                  <h3 className="text-[12px] font-semibold text-strong">Cleanup rules</h3>
                  <span className="truncate text-[11px] text-muted">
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
                <ul className="border-t border-border/60">
                  {rules.map((rule) => (
                    <li
                      key={rule.sender}
                      className={rowClass + ' min-h-[39px] gap-3 py-1 pr-3 pl-4'}
                    >
                      <span
                        className="min-w-0 flex-1 truncate text-[12px] text-foreground"
                        title={rule.sender}
                      >
                        {rule.sender}
                      </span>
                      <span className="shrink-0 text-[11px] text-muted">
                        Trash after {days(rule.days)}
                        {rule.keepUnread ? ' · keeps unread' : ''}
                      </span>
                      <IconButton
                        label={`Remove rule for ${rule.sender}`}
                        tooltipDelay={600}
                        className={iconButton + ' hover:text-danger'}
                        aria-disabled={cleanup.busy || undefined}
                        onClick={() => {
                          if (!cleanup.busy)
                            void cleanup.modify('gmail_cleanup_remove', { sender: rule.sender })
                        }}
                      >
                        <Trash2 size={14} aria-hidden />
                      </IconButton>
                    </li>
                  ))}
                </ul>
              )}
              {cleanup.error && <Notice>{cleanup.error}</Notice>}
            </div>
          )}
        </>
      )}
      {cleanup && ruleFor !== null && (
        <SenderCleanupDialog
          key={ruleFor}
          cleanup={cleanup}
          initialSender={ruleFor}
          accountName={accountName}
          close={() => setRuleFor(null)}
        />
      )}
    </section>
  )
}
