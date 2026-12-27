import { Notice } from '@inlark/ui'
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { AlertCircle, Check, ChevronUp, Info, RefreshCw, X } from '@inlark/ui/icons'
import { activitySummary, type MailActivityEntry, type MailActivity } from './mail-activity'

function StateIcon({ state }: { state: MailActivityEntry['state'] }) {
  if (state === 'pending')
    return (
      <RefreshCw size={13} className="shrink-0 text-muted motion-safe:animate-spin" aria-hidden />
    )
  if (state === 'error')
    return <AlertCircle size={14} className="shrink-0 text-danger" aria-hidden />
  return <Check size={14} className="shrink-0 text-success" aria-hidden />
}

/** The latest change that failed, until it is dismissed. Too important for the status line. */
export function MailProblem({
  activity,
  accountId,
  problem,
  dismissProblem,
  refresh,
  refreshing = false,
}: {
  activity: MailActivity
  accountId?: string
  /** A failure that isn’t about one change to mail. */
  problem?: string
  dismissProblem: () => void
  refresh: () => void
  refreshing?: boolean
}) {
  const entries = useSyncExternalStore(
    activity.subscribe,
    activity.getSnapshot,
    activity.getSnapshot,
  )
  const { current, errors } = activitySummary(entries, accountId)
  const failed = current?.state === 'error' ? current : undefined
  return (
    <>
      {problem && (
        <Notice
          layout="bar"
          className="shrink-0 border-t border-b-0 px-4"
          onDismiss={dismissProblem}
        >
          {problem}
        </Notice>
      )}
      {failed && (
        <Notice
          key={failed.id}
          layout="bar"
          className="shrink-0 border-t border-b-0 px-4"
          title={failed.text}
          action={{
            label: refreshing ? 'Refreshing…' : 'Refresh mail',
            run: refresh,
            disabled: refreshing,
          }}
          onDismiss={() => activity.dismiss(failed.id)}
        >
          {failed.subject && <p className="truncate">{failed.subject}</p>}
          {failed.detail && <p className="text-muted">{failed.detail}</p>}
          {!!failed.affectedSubjects?.length && (
            <p className="text-muted">
              Messages to check: {failed.affectedSubjects.slice(0, 3).join(', ')}
              {failed.affectedSubjects.length > 3 &&
                `, and ${failed.affectedSubjects.length - 3} more in Activity`}
            </p>
          )}
          {errors > 1 && (
            <p className="text-muted">
              {errors - 1} more {errors === 2 ? 'problem' : 'problems'} in Activity.
            </p>
          )}
        </Notice>
      )}
    </>
  )
}

/** A quiet, persistent home for work in progress and confirmations, and a record of failures. */
export function MailActivityStatus({
  activity,
  accountId,
  fallback = 'Ready',
  failed = false,
  notice,
  dismissNotice,
  refresh,
  refreshing = false,
}: {
  activity: MailActivity
  accountId?: string
  fallback?: ReactNode
  /** The fallback reports that mail couldn’t be refreshed. */
  failed?: boolean
  notice?: string
  dismissNotice?: () => void
  refresh?: () => void
  refreshing?: boolean
}) {
  const entries = useSyncExternalStore(activity.subscribe, activity.getSnapshot)
  const summary = activitySummary(entries, accountId)
  const current = summary.current
  const [expanded, setExpanded] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!expanded) return
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setExpanded(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      setExpanded(false)
      toggle.current?.focus()
    }
    document.addEventListener('pointerdown', outside)
    root.current?.addEventListener('keydown', escape)
    const element = root.current
    return () => {
      document.removeEventListener('pointerdown', outside)
      element?.removeEventListener('keydown', escape)
    }
  }, [expanded])
  const control =
    'shrink-0 rounded px-1.5 py-1 text-[11px] text-muted hover:bg-hover hover:text-foreground disabled:opacity-45 focus-visible:outline-2'
  // A failure is spelled out above the status line, which goes on reporting everything else.
  const since = current?.state === 'error' ? summary.entries.indexOf(current) : -1
  const latest = summary.entries
    .filter((entry, at) => entry.state === 'pending' || (entry.state === 'success' && at > since))
    .at(-1)
  const shownNotice = !summary.pending && !summary.errors ? notice : undefined
  const text =
    shownNotice || (summary.pending > 1 ? `Syncing ${summary.pending} changes…` : latest?.text)
  return (
    <div
      ref={root}
      className="relative flex min-w-0 flex-1 items-center gap-2 text-[11px] text-muted"
    >
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="flex min-w-0 flex-1 items-center gap-2"
      >
        {text ? (
          <>
            {latest && !shownNotice ? (
              <StateIcon state={latest.state} />
            ) : (
              <Info size={13} className="shrink-0" aria-hidden />
            )}
            <span className="truncate" title={text}>
              {text}
            </span>
          </>
        ) : failed ? (
          <>
            <AlertCircle size={14} className="shrink-0 text-star" aria-hidden />
            <span className="truncate text-secondary">{fallback}</span>
          </>
        ) : (
          fallback
        )}
      </div>
      {summary.undoable && (
        <button
          type="button"
          className={control + ' inline-flex items-center gap-1.5 text-primary'}
          aria-keyshortcuts="Z"
          onClick={() => activity.undoLatest(accountId)}
        >
          Undo
          <kbd aria-hidden className="rounded bg-hover px-1 font-sans text-[10px] text-muted">
            Z
          </kbd>
        </button>
      )}
      {failed && !text && refresh && (
        <button
          type="button"
          className={control + ' text-primary'}
          disabled={refreshing}
          onClick={refresh}
        >
          {refreshing ? 'Refreshing…' : 'Try again'}
        </button>
      )}
      {shownNotice && dismissNotice && (
        <button
          type="button"
          aria-label="Dismiss status"
          className={control}
          onClick={dismissNotice}
        >
          <X size={12} aria-hidden />
        </button>
      )}
      {summary.entries.length > 0 && (
        <button
          ref={toggle}
          type="button"
          className={control + ' inline-flex items-center gap-1.5'}
          aria-label={
            summary.errors
              ? expanded
                ? 'Hide details'
                : 'View details'
              : expanded
                ? 'Hide recent activity'
                : 'Show recent activity'
          }
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {summary.errors ? (expanded ? 'Hide details' : 'View details') : 'Activity'}
          <span
            className={
              'rounded px-1 text-[10px] tabular-nums ' +
              (summary.errors ? 'bg-danger/10 text-danger' : 'bg-hover')
            }
          >
            {summary.errors || summary.pending || summary.entries.length}
          </span>
          <ChevronUp size={12} className={expanded ? 'rotate-180' : ''} aria-hidden />
        </button>
      )}
      {expanded && (
        <section
          aria-label="Recent activity"
          className="absolute bottom-[calc(100%+12px)] left-0 z-40 w-[min(390px,calc(100vw-32px))] overflow-hidden rounded-lg border border-border-strong bg-raised text-foreground shadow-popup"
        >
          <header className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
            <h2 className="text-xs font-medium">Recent activity</h2>
            <button
              type="button"
              className={control}
              disabled={summary.entries.every((entry) => entry.state === 'pending')}
              onClick={() => activity.clear(accountId)}
            >
              Clear history
            </button>
          </header>
          <ol className="max-h-72 overflow-auto py-1">
            {[...summary.entries].reverse().map((entry) => (
              <li key={entry.id} className="flex items-start gap-2.5 px-3 py-2.5">
                <span className="pt-0.5">
                  <StateIcon state={entry.state} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className={'text-xs ' + (entry.state === 'error' ? 'text-danger' : '')}>
                    {entry.text}
                  </p>
                  {entry.subject && (
                    <p className="mt-0.5 truncate text-[11px] text-muted" title={entry.subject}>
                      {entry.subject}
                    </p>
                  )}
                  {entry.detail && (
                    <p className="mt-1 text-[11px] leading-relaxed text-muted">{entry.detail}</p>
                  )}
                  {!!entry.affectedSubjects?.length && (
                    <div className="mt-2">
                      <p className="text-[11px] font-medium text-muted">Messages to check</p>
                      <ul aria-label="Messages to check" className="mt-1 space-y-1">
                        {entry.affectedSubjects.map((subject, index) => (
                          <li
                            key={index}
                            className="truncate text-[11px] text-foreground"
                            title={subject}
                          >
                            {subject}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {entry.state === 'error' && refresh && (
                    <button
                      type="button"
                      className={control + ' mt-1 -ml-1.5 text-primary'}
                      disabled={refreshing}
                      onClick={refresh}
                    >
                      {refreshing ? 'Refreshing…' : 'Refresh mail'}
                    </button>
                  )}
                </div>
                {entry.state !== 'pending' && (
                  <button
                    type="button"
                    className={control}
                    aria-label={`Dismiss ${entry.text}`}
                    onClick={() => activity.dismiss(entry.id)}
                  >
                    <X size={12} aria-hidden />
                  </button>
                )}
              </li>
            ))}
            {!summary.entries.length && (
              <li className="px-3 py-4 text-xs text-muted">No recent activity.</li>
            )}
          </ol>
        </section>
      )}
    </div>
  )
}
