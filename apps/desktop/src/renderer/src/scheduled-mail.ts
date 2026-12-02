import type { GmailRecipients, NativeSend } from './jmap-native'

export type ScheduledMessage = {
  accountId: string
  identityId: string
  recipients: GmailRecipients
  subject: string
  body: string
  sendAt: number
}

export type OutboxState =
  'queued' | 'sending' | 'submitted' | 'rejected' | 'uncertain' | 'missed' | 'cancelled'
export type ScheduledEntry = ScheduledMessage & { id: number; state: OutboxState }

export const scheduleLimit = 20
export const scheduleHorizon = 30 * 24 * 3600 * 1000
// After a suspended/missed window, don't surprise the user with a late submission.
const grace = 2 * 60 * 1000

export function scheduledTime(raw: string, now = Date.now()) {
  const bits = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(raw)?.slice(1).map(Number)
  if (!bits) return null
  const [y, m, d, h, min] = bits
  const date = new Date(y, m - 1, d, h, min)
  if (
    date.getFullYear() !== y ||
    date.getMonth() !== m - 1 ||
    date.getDate() !== d ||
    date.getHours() !== h ||
    date.getMinutes() !== min
  )
    return null
  const time = date.valueOf()
  return time > now && time <= now + scheduleHorizon ? time : null
}

export function advanceSchedule(
  entries: ScheduledEntry[],
  now: number,
  activeAccount: string,
  busy: boolean,
) {
  const next = entries.map((entry): ScheduledEntry =>
    entry.state === 'queued' && entry.accountId === activeAccount && now >= entry.sendAt + grace
      ? { ...entry, state: 'missed' }
      : entry,
  )
  if (busy) return { entries: next, due: undefined }
  const due = next
    .filter((e) => e.state === 'queued' && e.accountId === activeAccount && e.sendAt <= now)
    .sort((a, b) => a.sendAt - b.sendAt || a.id - b.id)[0]
  return {
    entries: due
      ? next.map((e): ScheduledEntry => (e.id === due.id ? { ...e, state: 'sending' } : e))
      : next,
    due,
  }
}

export function scheduledOutcome(result?: NativeSend): OutboxState {
  return result?.status ?? 'uncertain'
}
