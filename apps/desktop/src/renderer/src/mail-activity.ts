export type ActivityState = 'pending' | 'success' | 'error'
export type MailActivityEntry = {
  id: number
  accountId?: string
  text: string
  detail?: string
  subject?: string
  affectedSubjects?: readonly string[]
  state: ActivityState
  /** Reverses this change. Present only while it can still be used. */
  undo?: () => void
}

/** Session activity stays available until dismissed; pending work and failures never time out. */
export class MailActivity {
  private entries: readonly MailActivityEntry[] = []
  private sequence = 0
  private listeners = new Set<() => void>()

  getSnapshot = () => this.entries
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  start(input: Omit<MailActivityEntry, 'id' | 'state'>) {
    const id = ++this.sequence
    this.publish([...this.entries, { ...input, id, state: 'pending' }])
    return id
  }

  finish(
    id: number,
    result: Pick<MailActivityEntry, 'text' | 'state' | 'detail' | 'affectedSubjects'>,
  ) {
    const entry = this.entries.find((entry) => entry.id === id)
    if (!entry) return
    this.publish([...this.entries.filter((entry) => entry.id !== id), { ...entry, ...result }])
  }

  /** Removes work that was called off, so no record claims it happened. */
  discard(id: number) {
    this.publish(this.entries.filter((entry) => entry.id !== id))
  }

  offerUndo(id: number, undo: () => void) {
    this.publish(this.entries.map((entry) => (entry.id === id ? { ...entry, undo } : entry)))
  }

  /** Single use: the offer is withdrawn before the reversal starts. */
  takeUndo(id: number) {
    const undo = this.entries.find((entry) => entry.id === id)?.undo
    if (undo) this.withdrawUndo(id)
    return undo
  }

  withdrawUndo(id: number) {
    this.publish(
      this.entries.map((entry) => (entry.id === id ? { ...entry, undo: undefined } : entry)),
    )
  }

  /** Waits for changes and messages on their way. False when they take too long. */
  settled(patience: number): Promise<boolean> {
    const done = () => this.entries.every((entry) => entry.state !== 'pending')
    if (done()) return Promise.resolve(true)
    return new Promise((resolve) => {
      const finish = (answer: boolean) => {
        clearTimeout(timer)
        stop()
        resolve(answer)
      }
      const timer = setTimeout(() => finish(false), patience)
      const stop = this.subscribe(() => {
        if (done()) finish(true)
      })
    })
  }

  /** The most recently started change that can still be reversed. */
  undoLatest(accountId?: string) {
    const latest = activitySummary(this.entries, accountId).undoable
    if (latest) this.takeUndo(latest.id)?.()
  }

  dismiss(id: number) {
    this.publish(this.entries.filter((entry) => entry.id !== id || entry.state === 'pending'))
  }

  clear(accountId?: string) {
    this.publish(
      this.entries.filter(
        (entry) => entry.state === 'pending' || (accountId && entry.accountId !== accountId),
      ),
    )
  }

  private publish(entries: readonly MailActivityEntry[]) {
    // Bound routine confirmations without silently dropping work or unresolved failures.
    const confirmations = entries.filter((entry) => entry.state === 'success').slice(-30)
    this.entries = entries.filter(
      (entry) => entry.state !== 'success' || confirmations.includes(entry),
    )
    for (const listener of this.listeners) listener()
  }
}

export function activitySummary(entries: readonly MailActivityEntry[], accountId?: string) {
  const scoped = entries.filter((entry) => !accountId || entry.accountId === accountId)
  const pending = scoped.filter((entry) => entry.state === 'pending')
  const errors = scoped.filter((entry) => entry.state === 'error')
  return {
    entries: scoped,
    pending: pending.length,
    errors: errors.length,
    // Entries move when they finish, so order by when the user acted.
    undoable: scoped
      .filter((entry) => entry.undo)
      .sort((a, b) => a.id - b.id)
      .at(-1),
    current: errors.at(-1) ?? pending.at(-1) ?? scoped.at(-1),
  }
}
