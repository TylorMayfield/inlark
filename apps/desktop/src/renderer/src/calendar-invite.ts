import { eventsOn, maxEvents, type CalendarEvent } from './calendar'
import type { LocalCalendarStore } from './calendar-store'

/** Which revision of an emailed event was saved, so an older email can't undo a newer one. */
export type InviteVersion = { sequence: number; stamp: string }

/** What answering needs. The files are complete except for the time of the answer. */
export type InviteReply = { to: string; from: string; accepted: string; declined: string }
export type InviteAnswer = 'accepted' | 'declined'

/** One event from an emailed .ics file. A repeating event is one invite with many dates. */
export type CalendarInvite = {
  /** Starts the ID of every date saved from this event. */
  key: string
  title: string
  organizer: string
  cancelled: boolean
  /** The organizer expects an answer, which adding the event does not send. */
  asksForReply: boolean
  /** Present only when the invite names the account that received it. */
  reply?: InviteReply
  /** How often it repeats, such as "weekly", or empty for a single event. */
  repeats: string
  /** Set when the email is about particular dates of a repeating event, not all of it. */
  occurrenceIds: string[]
  ended: boolean
  version: InviteVersion
  /** Empty when the time could not be read. */
  events: CalendarEvent[]
  /** The ID the first date has in a subscribed calendar that includes the same event. */
  feedId: string
}

export type InviteState =
  'new' | 'added' | 'update' | 'older' | 'cancelled' | 'ended' | 'unreadable'

/** 53 bits: enough that two real events never share an ID, and short enough to save. */
function hash(value: string): string {
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (const char of value) {
    const code = char.codePointAt(0)!
    a = Math.imul(a ^ code, 2654435761)
    b = Math.imul(b ^ code, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16).padStart(14, '0')
}

export const inviteKey = (uid: string) => `invite-${hash(uid)}-`
/** The original date names an occurrence, so moving it later keeps the same ID. */
export const inviteEventId = (uid: string, occurrence: string) => inviteKey(uid) + hash(occurrence)

export function feedEventId(uid: string, date: string, time: string): string {
  let value = 2166136261
  for (const char of `${uid}|${date}|${time}`)
    value = Math.imul(value ^ (char.codePointAt(0) ?? 0), 16777619)
  return 'ics-' + (value >>> 0).toString(16)
}

export function compareVersions(a: InviteVersion, b: InviteVersion): number {
  return a.sequence - b.sequence || a.stamp.localeCompare(b.stamp)
}

/** Never a real answer's time, so it is safe to swap for one. Short enough to stay on one line. */
export const unansweredStamp = 'DTSTAMP:19700101T000000Z'
export const answerFile = (reply: InviteReply, answer: InviteAnswer, now = new Date()) =>
  reply[answer].replace(unansweredStamp, 'DTSTAMP:' + now.toISOString().replace(/[-:]|\.\d+/g, ''))

/** Gmail ignores dots and anything after a plus, so invites reach people under several spellings. */
export function sameMailbox(a: string, b: string): boolean {
  const plain = (address: string) => {
    const [name = '', domain = ''] = address.trim().toLowerCase().split('@')
    return /^(gmail|googlemail)\.com$/.test(domain)
      ? name.replace(/\+.*/, '').replaceAll('.', '') + '@gmail.com'
      : name + '@' + domain
  }
  return plain(a) === plain(b)
}

const oldest: InviteVersion = { sequence: -1, stamp: '' }
const versionOf = (event: CalendarEvent) => event.invite ?? oldest

/** Saved dates this email speaks for. */
export function savedFromInvite(invite: CalendarInvite, events: CalendarEvent[]): CalendarEvent[] {
  if (invite.occurrenceIds.length)
    return events.filter((event) => invite.occurrenceIds.includes(event.id))
  return events.filter((event) => event.id.startsWith(invite.key))
}

const sameDetails = (a: CalendarEvent, b: CalendarEvent) =>
  (
    ['title', 'date', 'endDate', 'allDay', 'start', 'end', 'location', 'notes', 'call'] as const
  ).every((field) => a[field] === b[field])

export function inviteState(
  invite: CalendarInvite,
  events: CalendarEvent[],
  today: string,
): InviteState {
  const saved = savedFromInvite(invite, events)
  // A date changed by its own email is newer than the series without making the series old.
  const own = invite.occurrenceIds.length
    ? saved
    : saved.filter((event) => !event.invite?.occurrence)
  const newest = own.reduce(
    (latest, event) => (compareVersions(versionOf(event), latest) > 0 ? versionOf(event) : latest),
    oldest,
  )
  if (own.length && compareVersions(newest, invite.version) > 0) return 'older'
  if (invite.cancelled) return 'cancelled'
  if (!invite.events.length) return own.length ? 'added' : 'unreadable'
  if (!own.length) return invite.ended ? 'ended' : 'new'
  if (compareVersions(newest, invite.version) === 0) return 'added'
  if (
    !invite.repeats &&
    invite.events.every((event) =>
      own.some((item) => item.id === event.id && sameDetails(item, event)),
    )
  )
    return 'added'
  return invite.ended && !own.some((event) => event.endDate >= today) ? 'added' : 'update'
}

/** Saves the calendar and returns how to put it back, which fails if it has changed since. */
function replace(calendar: LocalCalendarStore, next: CalendarEvent[]): () => void {
  const before = calendar.getSnapshot()
  if (next.length > maxEvents)
    throw new Error('This calendar is full. Remove an event before adding more.')
  calendar.save(next, before.raw)
  const saved = calendar.getSnapshot().raw
  return () => calendar.save(before.events, saved)
}

/** Adds the event, or moves what was saved to its new details. Dates that have passed stay put. */
export function addInvite(
  calendar: LocalCalendarStore,
  invite: CalendarInvite,
  today: string,
): () => void {
  calendar.refresh()
  const { events } = calendar.getSnapshot()
  const incoming = new Set(invite.events.map((event) => event.id))
  const replaced = new Set(
    savedFromInvite(invite, events)
      .filter(
        (event) =>
          compareVersions(versionOf(event), invite.version) <= 0 &&
          (incoming.has(event.id) || event.endDate >= today),
      )
      .map((event) => event.id),
  )
  const kept = events.filter((event) => !replaced.has(event.id))
  const keptIds = new Set(kept.map((event) => event.id))
  return replace(calendar, [...kept, ...invite.events.filter((event) => !keptIds.has(event.id))])
}

/** A canceled series only loses the dates still to come. */
export function removableFromInvite(
  invite: CalendarInvite,
  events: CalendarEvent[],
  today: string,
): CalendarEvent[] {
  const saved = savedFromInvite(invite, events)
  return invite.cancelled ? saved.filter((event) => event.endDate >= today) : saved
}

export function removeInvite(
  calendar: LocalCalendarStore,
  invite: CalendarInvite,
  today: string,
): () => void {
  calendar.refresh()
  const { events } = calendar.getSnapshot()
  const removed = new Set(removableFromInvite(invite, events, today).map((event) => event.id))
  return replace(
    calendar,
    events.filter((event) => !removed.has(event.id)),
  )
}

/** The next date to show: today's or a later one, or else the first. */
export function nextDate(events: CalendarEvent[], today: string): CalendarEvent | undefined {
  const sorted = [...events].sort((a, b) =>
    `${a.date}T${a.start}`.localeCompare(`${b.date}T${b.start}`),
  )
  return (
    sorted.find((event) => event.date >= today || eventsOn([event], today).length > 0) ?? sorted[0]
  )
}

/** Emails often carry one event twice, as a message part and as a file. Keeps the newest of each. */
export function mergeInvites(invites: CalendarInvite[]): CalendarInvite[] {
  const merged = new Map<string, CalendarInvite>()
  for (const invite of invites) {
    const id = invite.key + invite.occurrenceIds.join()
    const known = merged.get(id)
    if (!known || compareVersions(invite.version, known.version) > 0) merged.set(id, invite)
  }
  return [...merged.values()]
}
