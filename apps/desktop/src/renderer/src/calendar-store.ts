import { calendarKey, decodeCalendar, maxEvents, type CalendarEvent } from './calendar'

export type CalendarSnapshot = { raw: string | null; events: CalendarEvent[]; blocked: boolean }
type Storage = { getItem(key: string): string | null; setItem(key: string, value: string): void }

/** One source for event editors and Codex additions, including same-window updates. */
export class LocalCalendarStore {
  private snapshot: CalendarSnapshot
  private listeners = new Set<() => void>()
  constructor(
    private storage: Storage,
    private key = calendarKey,
  ) {
    this.snapshot = this.read()
  }
  private read(): CalendarSnapshot {
    try {
      const raw = this.storage.getItem(this.key)
      return { raw, events: decodeCalendar(raw), blocked: false }
    } catch {
      return { raw: null, events: [], blocked: true }
    }
  }
  getSnapshot = () => this.snapshot
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  private publish(snapshot: CalendarSnapshot) {
    this.snapshot = snapshot
    this.listeners.forEach((listener) => listener())
  }
  refresh = () => {
    const next = this.read()
    if (next.raw !== this.snapshot.raw || next.blocked !== this.snapshot.blocked) this.publish(next)
  }
  save(events: CalendarEvent[], expectedRaw: string | null): void {
    const raw = JSON.stringify(events)
    decodeCalendar(raw)
    if (this.snapshot.blocked)
      throw new Error('Saved calendar events could not be read. Nothing was overwritten.')
    try {
      if (this.storage.getItem(this.key) !== expectedRaw) {
        this.refresh()
        throw new Error(
          'Calendar changed while you were editing. Close the editor and reopen it to load the latest events.',
        )
      }
      this.storage.setItem(this.key, raw)
    } catch (cause) {
      throw cause instanceof Error
        ? cause
        : new Error('Could not save Calendar. Your saved events were not changed.')
    }
    this.publish({ raw, events: JSON.parse(raw) as CalendarEvent[], blocked: false })
  }
  checkAdd(events: CalendarEvent[]): CalendarEvent[] {
    this.refresh()
    if (this.snapshot.blocked)
      throw new Error('Saved calendar events could not be read. Nothing was overwritten.')
    const next = [...this.snapshot.events]
    for (const event of events) if (!next.some(({ id }) => id === event.id)) next.push(event)
    if (next.length > maxEvents)
      throw new Error('This calendar is full. Remove an event before adding more.')
    decodeCalendar(JSON.stringify(next))
    return next
  }
  /** Stable proposal IDs make retrying a mixed task/event plan safe. */
  add(events: CalendarEvent[]): CalendarEvent[] {
    const next = this.checkAdd(events)
    this.save(next, this.snapshot.raw)
    return events.map((event) => next.find(({ id }) => id === event.id)!)
  }
}

let shared: LocalCalendarStore | undefined
export function localCalendarStore(): LocalCalendarStore {
  if (!shared) {
    // Delayed until the workspace opens; tests can supply storage independently.
    shared = new LocalCalendarStore({
      getItem: (key) => localStorage.getItem(key),
      setItem: (key, value) => localStorage.setItem(key, value),
    })
    window.addEventListener('storage', (event) => {
      if (event.key === null || event.key === calendarKey) shared?.refresh()
    })
  }
  return shared
}
