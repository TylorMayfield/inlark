import type { GmailRecipients } from './jmap-native'

export type ScheduledMessage = {
  accountId: string
  identityId: string
  recipients: GmailRecipients
  subject: string
  body: string
  sendAt: number
}

export type OutboxState =
  'queued' | 'sending' | 'submitted' | 'rejected' | 'uncertain' | 'cancelled'
export type ScheduledEntry = Omit<ScheduledMessage, 'accountId'> & {
  id: string
  state: OutboxState
  confirmedInSent: boolean
}

export const scheduleHorizon = 30 * 24 * 3600 * 1000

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
  return time >= now + 5000 && time <= now + scheduleHorizon ? time : null
}

export function canCheckSent(entry: ScheduledEntry) {
  return !entry.confirmedInSent && (entry.state === 'uncertain' || entry.state === 'submitted')
}

export function findSentCheck(entries: ScheduledEntry[], checked: ReadonlySet<string>) {
  // Look for ambiguous submissions first, and don't re-query every poll.
  return (
    entries.find(
      (entry) => entry.state === 'uncertain' && canCheckSent(entry) && !checked.has(entry.id),
    ) ?? entries.find((entry) => canCheckSent(entry) && !checked.has(entry.id))
  )
}
