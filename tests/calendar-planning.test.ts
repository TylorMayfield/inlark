import { describe, expect, it, vi } from 'vitest'
import {
  decodeCalendar,
  eventsOverlap,
  maxEvents,
  type CalendarEvent,
} from '../apps/desktop/src/renderer/src/calendar'
import { LocalCalendarStore } from '../apps/desktop/src/renderer/src/calendar-store'
import {
  applyPlan,
  parsePlan,
  planningPrompt,
} from '../apps/desktop/src/renderer/src/planning/model'

const event: CalendarEvent = {
  id: 'walk',
  title: 'Morning walk',
  date: '2026-12-07',
  endDate: '2026-12-07',
  allDay: false,
  start: '09:00',
  end: '10:00',
  notes: '',
  location: '',
}
function setup(initial: CalendarEvent[] = []) {
  let raw: string | null = JSON.stringify(initial)
  let refuseWrite = false
  const storage = {
    getItem: () => raw,
    setItem: (_key: string, next: string) => {
      if (refuseWrite) throw new Error('Disk full')
      raw = next
    },
  }
  const calendar = new LocalCalendarStore(storage)
  return {
    calendar,
    raw: () => raw,
    replace: (next: string) => {
      raw = next
    },
    refuse: (next: boolean) => {
      refuseWrite = next
    },
  }
}
const plan = (): CalendarEvent[] => [{ ...event, id: crypto.randomUUID(), title: 'Release review' }]

describe('calendar events', () => {
  it('still loads events linked to a task by the removed Tasks workspace, rejecting malformed links', () => {
    const linked = { ...event, taskId: 'task-id' }
    expect(decodeCalendar(JSON.stringify([linked]))).toEqual([linked])
    for (const taskId of ['', 17, 'a'.repeat(65)])
      expect(() => decodeCalendar(JSON.stringify([{ ...event, taskId }]))).toThrow(
        'Invalid calendar event',
      )
  })
  it('finds timed and multi-day overlaps without flagging adjacent meetings', () => {
    expect(eventsOverlap(event, { ...event, start: '09:30', end: '10:30' })).toBe(true)
    expect(eventsOverlap(event, { ...event, start: '10:00', end: '11:00' })).toBe(false)
    expect(eventsOverlap(event, { ...event, allDay: true })).toBe(true)
    expect(
      eventsOverlap(event, {
        ...event,
        date: '2026-12-06',
        endDate: '2026-12-07',
        start: '23:00',
        end: '00:00',
      }),
    ).toBe(false)
  })
})

describe('shared local calendar store', () => {
  it('publishes additions immediately and retries stable event IDs without duplicates', () => {
    const s = setup()
    const listener = vi.fn()
    const stop = s.calendar.subscribe(listener)
    const before = s.calendar.getSnapshot()
    s.calendar.add([event])
    expect(s.calendar.getSnapshot()).not.toBe(before)
    expect(listener).toHaveBeenCalledOnce()
    s.calendar.add([event])
    expect(s.calendar.getSnapshot().events).toEqual([event])
    expect(decodeCalendar(s.raw())).toEqual([event])
    stop()
  })
  it('rejects a stale editor snapshot after a same-window planner addition', () => {
    const s = setup([event])
    const editingRaw = s.calendar.getSnapshot().raw
    const added = { ...event, id: 'new', title: 'Plan made with Codex' }
    s.calendar.add([added])
    expect(() => s.calendar.save([{ ...event, title: 'Stale edit' }], editingRaw)).toThrow(
      'changed while',
    )
    expect(decodeCalendar(s.raw())).toEqual([event, added])
  })
  it('protects an external window’s updates and reloads its new snapshot', () => {
    const s = setup([event])
    const editingRaw = s.calendar.getSnapshot().raw
    s.replace(JSON.stringify([{ ...event, title: 'Other window' }]))
    expect(() => s.calendar.save([event], editingRaw)).toThrow('changed while')
    expect(s.calendar.getSnapshot().events[0]!.title).toBe('Other window')
  })
  it('never overwrites unreadable data and does not report failed writes as saved', () => {
    const s = setup()
    s.replace('corrupted')
    expect(() => s.calendar.add([event])).toThrow('could not be read')
    expect(s.raw()).toBe('corrupted')
    s.replace('[]')
    s.calendar.refresh()
    s.refuse(true)
    expect(() => s.calendar.add([event])).toThrow('Disk full')
    expect(s.calendar.getSnapshot().events).toEqual([])
  })
})

describe('assistant calendar planning', () => {
  it('reads events and strips model-supplied external actions, links and IDs', () => {
    const [planned] = parsePlan(
      '```json\n' +
        JSON.stringify([
          {
            ...event,
            taskId: 'untrusted',
            googleCalendar: 'primary',
            attendees: ['someone@example.com'],
          },
        ]) +
        '\n```',
    )
    expect(planned).toMatchObject({ title: event.title, date: event.date })
    for (const key of ['taskId', 'attendees', 'googleCalendar'])
      expect(planned).not.toHaveProperty(key)
    expect(planned!.id).not.toBe(event.id)
  })
  it('rejects bad ranges, unsupported recurrence, incomplete proposals, and oversized lists', () => {
    for (const value of [
      [{ ...event, end: '08:00' }],
      [{ ...event, date: '2026-02-30' }],
      [{ ...event, repeat: 'weekly' }],
      [{ title: 'missing date' }],
      [],
      Array(9).fill(event),
    ])
      expect(() => parsePlan(JSON.stringify(value))).toThrow()
  })
  it('uses today for relative dates, selected day for context, and bounds the UTF-8 prompt', () => {
    const prompt = planningPrompt(
      'Tomorrow at 10am',
      { date: '2026-12-18', events: [event] },
      '2026-12-07',
    )
    expect(prompt).toContain('Today is 2026-12-07')
    expect(prompt).toContain('"selectedDate":"2026-12-18"')
    expect(prompt).toContain('Resolve tomorrow/next week against today')
    expect(prompt).not.toMatch(/task/i)
    expect(() => planningPrompt('界'.repeat(1500))).toThrow('shorter')
    for (const date of ['2026-02-30', 'soon'])
      expect(() => planningPrompt('Lunch', { date })).toThrow('valid calendar date')
  })
  it('adds a plan once, even if it is applied twice', () => {
    const s = setup()
    const items = plan()
    expect(applyPlan(items, s.calendar)).toEqual(items)
    expect(applyPlan(items, s.calendar)).toEqual(items)
    expect(s.calendar.getSnapshot().events).toHaveLength(1)
  })
  it('can be added again after the calendar could not be saved', () => {
    const s = setup()
    const items = plan()
    s.refuse(true)
    expect(() => applyPlan(items, s.calendar)).toThrow('Disk full')
    expect(s.calendar.getSnapshot().events).toHaveLength(0)
    s.refuse(false)
    applyPlan(items, s.calendar)
    expect(s.calendar.getSnapshot().events).toHaveLength(1)
  })
  it('refuses a full calendar and invalid edits without saving anything', () => {
    const full = setup(
      Array.from({ length: maxEvents }, (_, index) => ({ ...event, id: `event-${index}` })),
    )
    expect(() => applyPlan(plan(), full.calendar)).toThrow('calendar is full')
    expect(full.calendar.getSnapshot().events).toHaveLength(maxEvents)
    const s = setup()
    expect(() => applyPlan([...plan(), { ...event, end: '08:00' }], s.calendar)).toThrow(
      'End must be after',
    )
    expect(s.calendar.getSnapshot().events).toEqual([])
  })
})
