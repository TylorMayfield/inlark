export const calendarKey = 'inlark.calendar.v1'
export const maxEvents = 2000
export const maxLocation = 180
export const maxNotes = 1000

export type CalendarEvent = {
  id: string
  title: string
  date: string
  endDate: string
  allDay: boolean
  start: string
  end: string
  location: string
  notes: string
  /** The meeting's call link, when the location and notes shown here don't include it. */
  call?: string
  /** Left by the removed Tasks workspace. Kept so saved calendars still load. */
  taskId?: string
  /** Which revision of an emailed event this is, and whether an email named just this date. */
  invite?: { sequence: number; stamp: string; occurrence?: true }
}
export type CalendarRequest = { date: string; sequence: number }

export function dateKey(value = new Date()) {
  return [value.getFullYear().toString().padStart(4, '0'), value.getMonth() + 1, value.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-')
}

export function localDate(key: string) {
  const [year, month, day] = key.split('-').map(Number)
  const value = new Date(2000, 0, 1, 12)
  value.setFullYear(year, month - 1, day)
  return value
}

export function addDays(key: string, days: number) {
  const value = localDate(key)
  value.setDate(value.getDate() + days)
  return dateKey(value)
}

export function periodStart(key: string, mode: 'month' | 'week') {
  return mode === 'month' ? key.slice(0, 7) + '-01' : addDays(key, -localDate(key).getDay())
}

export function shiftPeriod(key: string, step: number, mode: 'month' | 'week') {
  if (mode === 'week') return addDays(key, step * 7)
  const value = localDate(periodStart(key, mode))
  value.setMonth(value.getMonth() + step)
  return dateKey(value)
}

export function periodDays(key: string, mode: 'month' | 'week') {
  const start = periodStart(periodStart(key, mode), 'week')
  const count =
    mode === 'week'
      ? 7
      : Math.ceil(
          (localDate(periodStart(key, mode)).getDay() +
            localDate(addDays(shiftPeriod(key, 1, 'month'), -1)).getDate()) /
            7,
        ) * 7
  return Array.from({ length: count }, (_, index) => addDays(start, index))
}

const validInvite = (invite: CalendarEvent['invite']) =>
  !!invite &&
  Number.isSafeInteger(invite.sequence) &&
  typeof invite.stamp === 'string' &&
  invite.stamp.length <= 40

const validDate = (key: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(key) && key.slice(0, 4) !== '0000' && dateKey(localDate(key)) === key
const validTime = (time: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)

export function validateEvent(event: CalendarEvent) {
  if (!event.title.trim() || event.title.length > 120) return 'Enter a title (120 characters max).'
  if (!validDate(event.date) || !validDate(event.endDate) || event.endDate < event.date)
    return 'Choose a valid date range.'
  if (
    !event.allDay &&
    (!validTime(event.start) ||
      !validTime(event.end) ||
      `${event.endDate}T${event.end}` <= `${event.date}T${event.start}`)
  )
    return 'End must be after start.'
  if (event.location.length > maxLocation || event.notes.length > maxNotes)
    return 'The location or notes are too long.'
  return ''
}

export function decodeCalendar(raw: string | null): CalendarEvent[] {
  if (raw === null) return []
  const data: unknown = JSON.parse(raw)
  if (!Array.isArray(data) || data.length > maxEvents) throw new Error('Invalid calendar')
  const ids = new Set<string>()
  for (const event of data) {
    if (
      !event ||
      typeof event.allDay !== 'boolean' ||
      !['id', 'title', 'date', 'endDate', 'start', 'end', 'location', 'notes'].every(
        (part) => typeof event[part] === 'string',
      ) ||
      !event.id ||
      event.id.length > 64 ||
      (event.taskId !== undefined &&
        (typeof event.taskId !== 'string' || !event.taskId || event.taskId.length > 64)) ||
      (event.call !== undefined &&
        (typeof event.call !== 'string' || !event.call || event.call.length > 2048)) ||
      (event.invite !== undefined && !validInvite(event.invite)) ||
      ids.has(event.id) ||
      validateEvent(event)
    )
      throw new Error('Invalid calendar event')
    ids.add(event.id)
  }
  return data
}

export function eventsOn<T extends CalendarEvent>(events: T[], day: string) {
  return events
    .filter(
      (event) =>
        event.date <= day &&
        (day < event.endDate || (day === event.endDate && (event.allDay || event.end !== '00:00'))),
    )
    .sort(
      (a, b) =>
        Number(b.allDay) - Number(a.allDay) ||
        (a.date === day ? a.start : '').localeCompare(b.date === day ? b.start : '') ||
        a.title.localeCompare(b.title) ||
        a.id.localeCompare(b.id),
    )
}

export function eventsOverlap(a: CalendarEvent, b: CalendarEvent): boolean {
  const start = (event: CalendarEvent) => `${event.date}T${event.allDay ? '00:00' : event.start}`
  const end = (event: CalendarEvent) =>
    event.allDay ? `${event.endDate}T24:00` : `${event.endDate}T${event.end}`
  return start(a) < end(b) && start(b) < end(a)
}
