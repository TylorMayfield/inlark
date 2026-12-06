import { invoke } from '@tauri-apps/api/core'
import { Button, Modal } from '@inlark/ui'
import { ArrowLeft, Plus, Star, Trash2 } from '@inlark/ui/icons'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'

type Rule = { sender: string; days: number; keepUnread: boolean; createdAt: number }
const cadence = 15 * 60_000
const btn =
  'rounded-md border border-border-strong bg-surface px-3 py-1.5 text-xs font-medium hover:bg-hover focus-visible:outline-2 disabled:opacity-45'
const field =
  'w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm text-foreground focus-visible:outline-2'

export function useSenderCleanup(accountId: string, enabled: boolean, idle: boolean) {
  const [rules, setRules] = useState<Rule[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const running = useRef(false)
  const nextCheck = useRef(0)
  const scope = useRef('')
  scope.current = enabled ? accountId : ''
  const clearFeedback = useCallback(() => {
    setStatus('')
    setError('')
  }, [])
  const refetch = useCallback(async () => {
    if (!enabled || !accountId) return
    setError('')
    try {
      const result = await invoke<Rule[]>('gmail_cleanup_list', { accountId })
      if (scope.current === accountId) setRules(result)
    } catch {
      if (scope.current === accountId) setError('Could not load saved sender rules.')
    }
  }, [accountId, enabled])

  useEffect(() => {
    nextCheck.current = 0
    setRules(null)
    setStatus('')
    setError('')
    void refetch()
  }, [refetch])

  const run = useCallback(
    async (manual = false) => {
      if (
        !enabled ||
        !rules?.length ||
        !idle ||
        running.current ||
        (!manual && Date.now() < nextCheck.current)
      )
        return
      const mature = rules.some((rule) => Date.now() / 1000 >= rule.createdAt + rule.days * 86_400)
      if (!mature && !manual) return
      running.current = true
      nextCheck.current = Date.now() + cadence
      setBusy(true)
      setError('')
      try {
        const moved = await invoke<number>('gmail_cleanup_tick', { accountId })
        if (scope.current !== accountId) return
        if (moved) setRevision((n) => n + 1)
        if (manual || moved) {
          setStatus(
            moved
              ? `Moved ${moved} ${moved === 1 ? 'message' : 'messages'} to Gmail Trash.`
              : 'No messages were due for cleanup.',
          )
        }
      } catch (err) {
        if (scope.current === accountId)
          setError(typeof err === 'string' ? err : 'Could not complete the sender cleanup check.')
      } finally {
        running.current = false
        setBusy(false)
      }
    },
    [accountId, enabled, idle, rules],
  )

  useEffect(() => {
    if (!enabled || !idle || !rules?.length) return
    const runWhenDue = () => void run()
    const timer = window.setInterval(runWhenDue, 60_000)
    window.addEventListener('focus', runWhenDue)
    runWhenDue()
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', runWhenDue)
    }
  }, [enabled, idle, rules, run])

  async function modify(
    command: 'gmail_cleanup_add' | 'gmail_cleanup_remove',
    args: Record<string, string | boolean | number>,
  ) {
    if (!enabled || running.current || !rules) return false
    running.current = true
    setBusy(true)
    setError('')
    setStatus('')
    try {
      const next = await invoke<Rule[]>(command, { accountId, ...args })
      if (scope.current !== accountId) return false
      setRules(next)
      setStatus(command === 'gmail_cleanup_add' ? 'Sender rule added.' : 'Sender rule removed.')
      return true
    } catch (err) {
      if (scope.current === accountId)
        setError(typeof err === 'string' ? err : 'Could not save the sender rule.')
      return false
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return { rules, busy, status, error, revision, run, modify, refetch, clearFeedback }
}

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
            Only new Inbox mail received after you save this rule is included. Cleanup runs while
            inlark is open and Gmail is connected. Messages stay recoverable in Gmail Trash until
            Gmail deletes them; restored messages are kept.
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
          <p role="alert" className="text-xs text-danger">
            {cleanup.error}
          </p>
        )}
        {cleanup.rules === null && cleanup.error && (
          <button
            type="button"
            className={btn + ' justify-self-start'}
            onClick={() => void cleanup.refetch()}
          >
            Retry loading rules
          </button>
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
  close,
  embedded = false,
}: {
  cleanup: Cleanup
  accountName: string
  close?: () => void
  embedded?: boolean
}) {
  const [creating, setCreating] = useState(false)
  return (
    <section
      className={
        embedded ? 'native-settings-cleanup' : 'min-h-0 overflow-auto bg-surface p-5 sm:p-7'
      }
      aria-label="Sender cleanup settings"
    >
      <div className={embedded ? undefined : 'mx-auto max-w-2xl'}>
        {!embedded && close && (
          <button
            type="button"
            className="mb-6 inline-flex items-center gap-1.5 rounded-md px-1 py-1 text-xs text-muted hover:bg-hover focus-visible:outline-2"
            onClick={close}
          >
            <ArrowLeft size={14} aria-hidden /> Back to mail
          </button>
        )}
        <header className={embedded ? 'native-settings-cleanup-account' : 'mb-6'}>
          {!embedded && (
            <>
              <p className="mb-2 text-xs font-medium text-muted">Settings / Mail</p>
              <h2 className="text-2xl font-semibold tracking-tight">Sender cleanup</h2>
              <p className="mt-2 text-sm text-muted">
                Automatically move older mail from specific senders to Trash.
              </p>
            </>
          )}
          <p className="mt-1 break-all text-xs text-muted">Rules for {accountName}</p>
        </header>
        <div className="native-settings-cleanup-bar flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">
            Sender rules {cleanup.rules ? `· ${cleanup.rules.length}` : ''}
          </h3>
          <div className="flex gap-2">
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
          <p role="alert" className="mt-2 text-xs text-muted">
            {cleanup.error}
          </p>
        )}
        {cleanup.status && (
          <p role="status" className="mt-2 text-xs text-muted">
            {cleanup.status}
          </p>
        )}
        {cleanup.rules === null ? (
          !cleanup.error ? (
            <p className="mt-2 text-xs text-muted">Loading rules…</p>
          ) : (
            <button type="button" className={btn + ' mt-2'} onClick={() => void cleanup.refetch()}>
              Retry loading rules
            </button>
          )
        ) : cleanup.rules.length === 0 ? (
          <div className={embedded ? 'native-settings-cleanup-empty' : 'mt-2'}>
            <p className="text-[13px] font-medium text-secondary">No sender rules yet</p>
            <p className="mt-1.5 text-xs leading-relaxed text-muted">
              Create one here or choose Create sender cleanup rule from an email’s options menu.
            </p>
          </div>
        ) : (
          <ul className="native-settings-cleanup-rules mt-2 divide-y divide-border rounded-lg border border-border">
            {cleanup.rules.map((rule) => (
              <li key={rule.sender} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="break-all text-sm">{rule.sender}</p>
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
        <p className="mt-4 text-xs leading-relaxed text-muted">
          Rules apply to new Inbox messages only. Starred messages are always kept. Cleanup runs
          while inlark is open and Gmail is connected.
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
