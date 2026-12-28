import ICAL from 'ical.js'
import { addDays, dateKey } from './calendar'
import { expandEvents, short, uidOf, withZones } from './calendar-feed-parser'
import {
  feedEventId,
  inviteEventId,
  sameMailbox,
  unansweredStamp,
  inviteKey,
  type CalendarInvite,
  type InviteReply,
  type InviteVersion,
} from './calendar-invite'

/** Repeating events are saved as separate dates, so take a year of them at most. */
const repeatDays = 365
const maxDates = 100
const maxInvites = 50

const text = (component: ICAL.Component, name: string) => {
  const value = component.getFirstPropertyValue(name)
  return value === null || value === undefined ? '' : String(value)
}
const occurrenceName = (time: ICAL.Time) =>
  time.isDate ? time.toString() : time.toJSDate().toISOString()

function timestamp(component: ICAL.Component): string {
  for (const name of ['dtstamp', 'last-modified']) {
    const value = component.getFirstPropertyValue(name)
    if (value instanceof ICAL.Time) {
      const date = value.toJSDate()
      if (!Number.isNaN(date.valueOf())) return date.toISOString()
    }
  }
  return ''
}

function versionOf(component: ICAL.Component): InviteVersion {
  const sequence = Number(text(component, 'sequence'))
  return {
    sequence: Number.isSafeInteger(sequence) && sequence > 0 ? sequence : 0,
    stamp: timestamp(component),
  }
}

const isCancelled = (component: ICAL.Component) =>
  text(component, 'status').toUpperCase() === 'CANCELLED'

function organizerOf(component: ICAL.Component): string {
  const property = component.getFirstProperty('organizer')
  if (!property) return ''
  const name = property.getParameter('cn')
  return (
    short(Array.isArray(name) ? name[0] : name, 120) ||
    short(String(property.getFirstValue() ?? '').replace(/^mailto:/i, ''), 120)
  )
}

const addressOf = (property: ICAL.Property | null) => {
  const value = String(property?.getFirstValue() ?? '')
  const address = value.replace(/^mailto:/i, '').trim()
  return /^mailto:/i.test(value) && /^[^@\s<>,;]+@[^@\s<>,;]+$/.test(address) ? address : ''
}

/** The answer the organizer's calendar understands: the same event, with one guest and a decision. */
function replyTo(
  root: ICAL.Component,
  component: ICAL.Component,
  account: string,
): InviteReply | undefined {
  const organizer = component.getFirstProperty('organizer')
  const to = addressOf(organizer)
  const guest = component
    .getAllProperties('attendee')
    .find((attendee) => sameMailbox(addressOf(attendee), account))
  if (!organizer || !to || !guest || !account || sameMailbox(to, account)) return undefined
  const file = (decision: string) => {
    const calendar = new ICAL.Component('vcalendar')
    calendar.addPropertyWithValue('prodid', '-//inlark//Mail//EN')
    calendar.addPropertyWithValue('version', '2.0')
    calendar.addPropertyWithValue('method', 'REPLY')
    for (const zone of root.getAllSubcomponents('vtimezone'))
      calendar.addSubcomponent(new ICAL.Component(zone.toJSON()))
    const event = new ICAL.Component('vevent')
    const copy = (property: ICAL.Property) => {
      const added = new ICAL.Property(structuredClone(property.toJSON()))
      event.addProperty(added)
      return added
    }
    event.addPropertyWithValue('dtstamp', ICAL.Time.fromDateTimeString('1970-01-01T00:00:00Z'))
    for (const name of [
      'uid',
      'sequence',
      'recurrence-id',
      'dtstart',
      'dtend',
      'duration',
      'rrule',
      'summary',
      'location',
    ]) {
      const property = component.getFirstProperty(name)
      if (property) copy(property)
    }
    copy(organizer)
    const answer = copy(guest)
    answer.setParameter('partstat', decision)
    answer.removeParameter('rsvp')
    calendar.addSubcomponent(event)
    const text = calendar.toString()
    if (!text.includes(unansweredStamp)) throw new Error('Could not prepare an answer.')
    return text + '\r\n'
  }
  return { to, from: account, accepted: file('ACCEPTED'), declined: file('DECLINED') }
}

const units: Record<string, [string, string]> = {
  DAILY: ['daily', 'days'],
  WEEKLY: ['weekly', 'weeks'],
  MONTHLY: ['monthly', 'months'],
  YEARLY: ['yearly', 'years'],
}
function repeatsOf(component: ICAL.Component): string {
  const rule = component.getFirstPropertyValue('rrule')
  if (!(rule instanceof ICAL.Recur)) return component.hasProperty('rdate') ? 'on several dates' : ''
  const unit = units[rule.freq]
  if (!unit) return 'often'
  return rule.interval > 1 ? `every ${rule.interval} ${unit[1]}` : unit[0]
}

const offsetAt = (format: Intl.DateTimeFormat, time: number) => {
  const part = Object.fromEntries(
    format.formatToParts(time).map(({ type, value }) => [type, value]),
  )
  const wall = Date.UTC(+part.year!, +part.month! - 1, +part.day!, +part.hour!, +part.minute!)
  return Math.round((wall - time) / 60000)
}

/**
 * Many booking sites name a zone such as America/New_York without describing it. This device knows
 * those zones, so describe them from its own data instead of guessing or giving up.
 */
function describeZone(tzid: string, firstYear: number, lastYear: number): ICAL.Component | null {
  let format: Intl.DateTimeFormat
  try {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: tzid,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    })
  } catch {
    return null
  }
  const day = 86400_000
  const pad = (value: number) => String(value).padStart(2, '0')
  const offset = (minutes: number) =>
    (minutes < 0 ? '-' : '+') +
    pad(Math.floor(Math.abs(minutes) / 60)) +
    pad(Math.abs(minutes) % 60)
  const lines = ['BEGIN:VTIMEZONE', `TZID:${tzid}`]
  const observe = (time: number, from: number, to: number) =>
    lines.push(
      to > from ? 'BEGIN:DAYLIGHT' : 'BEGIN:STANDARD',
      'DTSTART:' + new Date(time + from * 60000).toISOString().replace(/[-:]|\.\d+Z/g, ''),
      `TZOFFSETFROM:${offset(from)}`,
      `TZOFFSETTO:${offset(to)}`,
      to > from ? 'END:DAYLIGHT' : 'END:STANDARD',
    )
  let time = Date.UTC(firstYear - 1, 0, 1)
  let current = offsetAt(format, time)
  observe(time, current, current)
  for (const end = Date.UTC(lastYear + 1, 11, 31); time < end; time += day) {
    const next = offsetAt(format, time + day)
    if (next === current) continue
    let low = time
    let high = time + day
    while (high - low > 60000) {
      const middle = low + Math.floor((high - low) / 120000) * 60000
      if (offsetAt(format, middle) === current) low = middle
      else high = middle
    }
    observe(high, current, next)
    current = next
  }
  lines.push('END:VTIMEZONE')
  return new ICAL.Component(ICAL.parse(lines.join('\r\n')))
}

function addMissingZones(root: ICAL.Component, components: ICAL.Component[], today: string) {
  const known = new Set(root.getAllSubcomponents('vtimezone').map((zone) => text(zone, 'tzid')))
  const missing = new Map<string, number[]>()
  for (const component of components)
    for (const name of ['dtstart', 'dtend', 'recurrence-id']) {
      const property = component.getFirstProperty(name)
      const tzid = property?.getParameter('tzid')
      const value = property?.getFirstValue()
      if (typeof tzid !== 'string' || known.has(tzid) || !(value instanceof ICAL.Time)) continue
      missing.set(tzid, [...(missing.get(tzid) ?? []), value.year])
    }
  const thisYear = Number(today.slice(0, 4))
  for (const [tzid, years] of [...missing].slice(0, 10)) {
    const first = Math.min(...years)
    const last = Math.max(...years, thisYear + 1)
    // Far-off years would take long to scan and are never a real invite.
    if (first < 1970 || last - first > 60 || last > thisYear + 60) continue
    const zone = describeZone(tzid, first, last)
    if (zone) root.addSubcomponent(zone)
  }
}

/** Reads the events an email offers. Answers from guests carry .ics files too, and are left out. */
export function parseInvites(data: string, today = dateKey(), account = ''): CalendarInvite[] {
  if (data.length > 2 * 1024 * 1024) throw new Error('This invite is too large.')
  const source = new ICAL.Component(ICAL.parse(data))
  if (source.name !== 'vcalendar') throw new Error('Expected an iCalendar file.')
  const method = text(source, 'method').toUpperCase()
  if (!['', 'REQUEST', 'PUBLISH', 'ADD', 'CANCEL'].includes(method)) return []
  const entries = source.getAllSubcomponents('vevent')
  if (entries.length > 2000) throw new Error('This invite has too many entries.')
  for (const component of entries)
    if (!uidOf(component))
      component.updatePropertyWithValue(
        'uid',
        `${text(component, 'summary')}|${text(component, 'dtstart')}`,
      )
  addMissingZones(source, entries, today)
  // Times remember the zone they were first read with, so read them again with every zone known.
  const root = new ICAL.Component(source.toJSON())
  const groups = new Map<string, ICAL.Component[]>()
  for (const component of root.getAllSubcomponents('vevent')) {
    const uid = short(uidOf(component), 1000)
    const group = groups.get(uid)
    if (group) group.push(component)
    else groups.set(uid, [component])
  }
  return withZones(root, () =>
    [...groups].slice(0, maxInvites).map(([uid, group]) => {
      const series = group.find((component) => !component.hasProperty('recurrence-id'))
      const main = series ?? group[0]!
      const repeats = series ? repeatsOf(series) : ''
      const cancelled =
        method === 'CANCEL' || (series ? isCancelled(series) : group.every(isCancelled))
      const version = group
        .map(versionOf)
        .reduce((a, b) => ((b.sequence - a.sequence || b.stamp.localeCompare(a.stamp)) > 0 ? b : a))
      const start = main.getFirstPropertyValue('dtstart')
      const startDay = start instanceof ICAL.Time ? start.toString().slice(0, 10) : today
      const expand = (from: string, to: string) =>
        expandEvents(group, {
          from,
          to,
          max: maxDates,
          includeCancelled: cancelled,
          id: (id, occurrence) => inviteEventId(id, occurrence ? occurrenceName(occurrence) : ''),
        }).events
      let events = []
      if (repeats) {
        const from = startDay > today ? startDay : today
        events = expand(from, addDays(from, repeatDays))
        if (!events.length) events = expand(startDay, addDays(startDay, repeatDays))
      } else events = expand('0001-01-01', '9999-12-29')
      const first = events[0]
      return {
        key: inviteKey(uid),
        title: short(main.getFirstPropertyValue('summary'), 120) || 'Untitled event',
        organizer: organizerOf(main),
        cancelled,
        asksForReply: method === 'REQUEST',
        reply: method === 'REQUEST' && !cancelled ? replyTo(root, main, account) : undefined,
        repeats,
        occurrenceIds: series
          ? []
          : group.flatMap((component) => {
              const time = component.getFirstPropertyValue('recurrence-id')
              return time instanceof ICAL.Time ? [inviteEventId(uid, occurrenceName(time))] : []
            }),
        ended: events.length > 0 && events.every((event) => event.endDate < today),
        version,
        events: events.map((event) => ({
          ...event,
          invite: { ...version, ...(series ? {} : { occurrence: true as const }) },
        })),
        feedId: first ? feedEventId(uid, first.date, first.start) : '',
      }
    }),
  )
}
