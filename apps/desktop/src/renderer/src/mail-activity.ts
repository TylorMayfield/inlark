export type ActivityState = 'pending' | 'success' | 'error'
export type MailActivityEntry = {
  id: number
  accountId?: string
  text: string
  detail?: string
  subject?: string
  affectedSubjects?: readonly string[]
  state: ActivityState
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
    current: errors.at(-1) ?? pending.at(-1) ?? scoped.at(-1),
  }
}
