import { describe, expect, it } from 'vitest'
import {
  addDays,
  decodeCalendar,
  eventsOn,
  periodDays,
  shiftPeriod,
  validateEvent,
  type CalendarEvent,
} from '../apps/desktop/src/renderer/src/calendar'

const event: CalendarEvent = {
  id: 'one',
  title: 'Morning walk',
  date: '2026-12-02',
  endDate: '2026-12-02',
  allDay: false,
  start: '09:00',
  end: '10:00',
  location: '',
  notes: '',
}

describe('on-device calendar', () => {
  it('fills complete weeks and preserves dates across month, year and DST boundaries', () => {
    expect(periodDays('2026-12-02', 'month')).toHaveLength(35)
    expect(periodDays('2026-12-02', 'week')).toEqual([
      '2026-11-29',
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
    ])
    expect(shiftPeriod('2026-12-31', 1, 'month')).toBe('2027-01-01')
    expect(addDays('2026-03-07', 2)).toBe('2026-03-09')
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
  })
  it('rejects invalid dates, blank titles and zero-length or reversed timed events', () => {
    expect(validateEvent(event)).toBe('')
    expect(validateEvent({ ...event, date: '2026-02-29' })).not.toBe('')
    expect(validateEvent({ ...event, title: '  ' })).not.toBe('')
    expect(validateEvent({ ...event, end: '09:00' })).not.toBe('')
    expect(validateEvent({ ...event, endDate: '2026-12-03', end: '00:00' })).toBe('')
  })
  it('shows inclusive all-day dates, but does not show an overnight event on a midnight endpoint', () => {
    const allDay = { ...event, id: 'all', allDay: true, endDate: '2026-12-03' }
    const midnight = { ...event, id: 'overnight', endDate: '2026-12-03', end: '00:00' }
    expect(eventsOn([event, midnight, allDay], '2026-12-02').map(({ id }) => id)).toEqual([
      'all',
      'one',
      'overnight',
    ])
    expect(eventsOn([event, midnight, allDay], '2026-12-03')).toEqual([allDay])
  })
  it('rejects unreadable records and duplicate event IDs instead of silently replacing them', () => {
    expect(decodeCalendar(null)).toEqual([])
    expect(decodeCalendar(JSON.stringify([event]))).toEqual([event])
    for (const value of [
      'not json',
      '{}',
      '[null]',
      JSON.stringify([event, event]),
      JSON.stringify([{ ...event, notes: 42 }]),
    ])
      expect(() => decodeCalendar(value)).toThrow()
  })
})
