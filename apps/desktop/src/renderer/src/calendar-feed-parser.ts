import ICAL from 'ical.js'
import { addDays, dateKey, validateEvent, type CalendarEvent } from './calendar'
import { feedEventId } from './calendar-invite'

export type ParsedFeed = { events: CalendarEvent[]; limited: boolean }
const maxOccurrences = 1000
const dayStamp = (t: ICAL.Time) =>
  [t.year, t.month, t.day].map((n, i) => String(n).padStart(i ? 2 : 4, '0')).join('-')
export const short = (value: unknown, size: number) =>
  typeof value === 'string' ? value.replaceAll('\0', '').trim().slice(0, size) : ''
const pad = (n: number) => String(n).padStart(2, '0')

function stamp(t: ICAL.Time) {
  if (t.isDate) return { date: dayStamp(t), time: '' }
  const day = t.toJSDate()
  return { date: dateKey(day), time: pad(day.getHours()) + ':' + pad(day.getMinutes()) }
}

export const uidOf = (component: ICAL.Component) => {
  const uid = component.getFirstPropertyValue('uid')
  return typeof uid === 'string' ? uid : ''
}

/** ical.js keeps time zones in one shared list, so each file gets it to itself. */
export function withZones<T>(root: ICAL.Component, run: () => T): T {
  ICAL.TimezoneService.reset()
  try {
    for (const zone of root.getAllSubcomponents('vtimezone')) {
      const tz = new ICAL.Timezone(zone)
      if (tz.tzid && !['UTC', 'Z', 'GMT'].includes(tz.tzid)) ICAL.TimezoneService.register(tz)
    }
    return run()
  } finally {
    ICAL.TimezoneService.reset()
  }
}

export function parseFeed(data: string, now = dateKey()): ParsedFeed {
  if (data.length > 2 * 1024 * 1024) throw new Error('The calendar feed is too large.')
  const root = new ICAL.Component(ICAL.parse(data))
  if (root.name !== 'vcalendar') throw new Error('Expected an iCalendar subscription.')
  const components = root.getAllSubcomponents('vevent')
  if (root.getAllSubcomponents('vtimezone').length > 80 || components.length > 15000)
    throw new Error('This calendar feed has too many entries.')
  return withZones(root, () =>
    expandEvents(components, {
      from: addDays(now, -366),
      to: addDays(now, 730),
      max: maxOccurrences,
      id: (uid, _occurrence, event) => feedEventId(uid, event.date, event.start),
    }),
  )
}

/** Turns events into the dates they fall on. Call inside withZones. */
export function expandEvents(
  components: ICAL.Component[],
  {
    from,
    to,
    max,
    includeCancelled = false,
    id,
  }: {
    from: string
    to: string
    max: number
    includeCancelled?: boolean
    /** The occurrence is the date the series gave it, before any move. */
    id: (
      uid: string,
      occurrence: ICAL.Time | null,
      event: Pick<CalendarEvent, 'date' | 'start'>,
    ) => string
  },
): ParsedFeed {
  const results: CalendarEvent[] = []
  const ids = new Set<string>()
  const isCancelled = (component: ICAL.Component) =>
    !includeCancelled &&
    String(component.getFirstPropertyValue('status')).toUpperCase() === 'CANCELLED'
  let limited = false
  let remaining = 60000
  const groups = new Map<string, ICAL.Component[]>()
  for (const component of components) {
    const uid = uidOf(component)
    if (!uid) {
      limited = true
      continue
    }
    const group = groups.get(uid)
    if (group) group.push(component)
    else groups.set(uid, [component])
  }
  function append(
    item: ICAL.Event,
    start: ICAL.Time,
    end: ICAL.Time,
    occurrence: ICAL.Time | null,
  ) {
    if (isCancelled(item.component)) return
    for (const key of ['dtstart', 'dtend', 'recurrence-id']) {
      const tzid = item.component.getFirstProperty(key)?.getParameter('tzid')
      if (typeof tzid === 'string' && !ICAL.TimezoneService.has(tzid)) {
        limited = true
        return
      }
    }
    const a = stamp(start)
    let b = stamp(end)
    if (start.isDate && b.date > a.date) b = { ...b, date: addDays(b.date, -1) }
    if (!start.isDate && b.date + b.time <= a.date + a.time) {
      // In iCalendar a timed event without DTEND or DURATION is a single instant.
      const minute = new Date(start.toJSDate().getTime() + 60000)
      b = { date: dateKey(minute), time: pad(minute.getHours()) + ':' + pad(minute.getMinutes()) }
    }
    if (a.date > to || b.date < from) return
    const stableId = id(short(item.uid, 1000), occurrence, { date: a.date, start: a.time })
    const event: CalendarEvent = {
      id: ids.has(stableId) ? stableId + '-' + results.length : stableId,
      title: short(item.summary, 120) || 'Untitled event',
      date: a.date,
      endDate: b.date,
      allDay: start.isDate,
      start: a.time,
      end: b.time,
      location: short(item.location, 180),
      notes: short(item.description, 1000),
    }
    if (!validateEvent(event)) {
      ids.add(event.id)
      results.push(event)
    } else limited = true
  }
  const recurLimit = addDays(to, 2)
  for (const group of groups.values()) {
    if (results.length >= max || remaining < 1) {
      limited = true
      break
    }
    const plain = group.filter((x) => !x.hasProperty('recurrence-id'))
    const exceptions = group.filter((x) => x.hasProperty('recurrence-id'))
    if (plain.length > 1) limited = true
    try {
      if (!plain.length) {
        for (const comp of exceptions) {
          if (results.length >= max) {
            limited = true
            break
          }
          if (!comp.hasProperty('dtstart')) continue
          const instance = new ICAL.Event(comp)
          append(instance, instance.startDate, instance.endDate, instance.recurrenceId)
        }
        continue
      }
      const item = new ICAL.Event(plain[0], { exceptions })
      if (isCancelled(item.component)) continue
      if (!item.isRecurring()) {
        append(item, item.startDate, item.endDate, null)
        continue
      }
      const cancelled = new Set(
        exceptions.filter(isCancelled).flatMap((comp) => {
          const key = new ICAL.Event(comp).recurrenceId
          return key
            ? [key.toString(), key.convertToZone(ICAL.Timezone.utcTimezone).toString()]
            : []
        }),
      )
      const recurrence = item.iterator()
      const seenExceptions = new Set<ICAL.Component>()
      for (let i = 0; ; i++) {
        if (--remaining < 0 || i === 10000 || results.length >= max) {
          limited = true
          break
        }
        const next = recurrence.next()
        if (!next || dayStamp(next) > recurLimit) break
        if (
          cancelled.has(next.toString()) ||
          cancelled.has(next.convertToZone(ICAL.Timezone.utcTimezone).toString())
        )
          continue
        const actual = item.getOccurrenceDetails(next)
        if (actual.item.component !== item.component) seenExceptions.add(actual.item.component)
        append(actual.item, actual.startDate, actual.endDate, next)
      }
      // An explicit override may have moved into our window from beyond it.
      for (const comp of exceptions) {
        if (!comp.hasProperty('dtstart') || seenExceptions.has(comp)) continue
        if (results.length >= max) {
          limited = true
          break
        }
        const moved = new ICAL.Event(comp)
        append(moved, moved.startDate, moved.endDate, moved.recurrenceId)
      }
    } catch {
      limited = true
    }
  }
  return { events: results, limited }
}
