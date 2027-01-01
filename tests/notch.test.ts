import { describe, expect, it, vi } from 'vitest'
import type { CalendarEvent } from '../apps/desktop/src/renderer/src/calendar'
import {
  describeAlert,
  groupAlerts,
} from '../apps/desktop/src/renderer/src/native-mail/alerts/alerts'
import { mailNotchAlert } from '../apps/desktop/src/renderer/src/native-mail/alerts/notch-alert'
import { startingCalls } from '../apps/desktop/src/renderer/src/notch/calls'
import {
  startsIn,
  withAlert,
  withoutExpired,
  type NotchAlert,
} from '../apps/desktop/src/renderer/src/notch/model'
import { degrees, hourLabel, isPlace, sky } from '../apps/desktop/src/renderer/src/weather/model'

const alert = (id: string, until = 100): NotchAlert => ({
  id,
  kind: 'reply',
  title: id,
  detail: '',
  until,
  action: 'Open',
  run: () => {},
})
const message = {
  id: 'm',
  threadId: 't',
  from: [{ name: 'Maya Lin', email: 'maya@example.test' }],
  keywords: {},
  hasAttachment: false,
}

describe('alerts in the notch', () => {
  it('keeps the newest few, once each, until they expire', () => {
    const all = ['a', 'b', 'c', 'd', 'b'].reduce<NotchAlert[]>(
      (l, id) => withAlert(l, alert(id)),
      [],
    )
    expect(all.map(({ id }) => id)).toEqual(['b', 'd', 'c'])
    const mixed = [alert('a', 50), alert('b', 150)]
    expect(withoutExpired(mixed, 100)).toEqual([mixed[1]])
    expect(withoutExpired(mixed, 10)).toBe(mixed)
  })

  it('offers a code to copy and anything else to open', () => {
    const open = vi.fn()
    const code = mailNotchAlert(describeAlert(message, 'code', '', '482913'), open, 0)
    expect(code).toMatchObject({ kind: 'code', action: 'Copy', title: '482913 is your code' })
    const reply = mailNotchAlert(describeAlert(message, 'reply', 'me@self.test', 'Yes'), open, 0)
    expect(reply).toMatchObject({ kind: 'reply', action: 'Open', detail: 'Yes · me@self.test' })
    void reply.run()
    expect(open).toHaveBeenCalledWith('m')
    const several = groupAlerts(Array.from({ length: 4 }, () => describeAlert(message, 'reply')))
    expect(mailNotchAlert(several[0], open).kind).toBe('mail')
  })
})

describe('calls about to start', () => {
  const event = (props: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id: 'e',
    title: 'Design review',
    date: '2026-12-31',
    endDate: '2026-12-31',
    allDay: false,
    start: '14:00',
    end: '14:30',
    location: 'https://meet.google.com/abc-defg-hij',
    notes: '',
    ...props,
  })
  const at = (time: string) => new Date(`2026-12-31T${time}`).getTime()

  it('finds them from five minutes before until ten after', () => {
    expect(startingCalls([event()], at('13:54'))).toEqual([])
    expect(startingCalls([event()], at('13:55'))).toHaveLength(1)
    expect(startingCalls([event()], at('14:09'))).toHaveLength(1)
    expect(startingCalls([event()], at('14:10'))).toEqual([])
    expect(startingCalls([event({ end: '14:05' })], at('14:06'))).toEqual([])
  })

  it('skips events without a call, and the same call in another calendar', () => {
    expect(startingCalls([event({ location: 'Room 4' })], at('14:00'))).toEqual([])
    expect(startingCalls([event({ allDay: true })], at('14:00'))).toEqual([])
    expect(startingCalls([event(), event({ id: 'copy' })], at('14:00'))).toHaveLength(1)
  })

  it('says how long is left', () => {
    expect(startsIn(300_000, 0)).toBe('Starts in 5 minutes')
    expect(startsIn(30_000, 0)).toBe('Starts in 1 minute')
    expect(startsIn(0, 20_000)).toBe('Starting now')
    expect(startsIn(0, 120_000)).toBe('Already started')
  })
})

describe('weather', () => {
  it('reads the codes', () => {
    expect([0, 2, 3, 45, 51, 65, 73, 80, 86, 95].map(sky)).toEqual([
      'clear',
      'partly',
      'cloudy',
      'fog',
      'rain',
      'rain',
      'snow',
      'rain',
      'snow',
      'storm',
    ])
  })

  it('uses Fahrenheit only where people do', () => {
    expect(degrees(10, 'en-US')).toBe('50°')
    expect(degrees(10, 'en-GB')).toBe('10°')
    expect(degrees(-0.3, 'de')).toBe('0°')
    expect(hourLabel('2026-12-31T21:00', 'en-US')).toBe('9pm')
  })

  it('ignores a saved place it can’t read', () => {
    expect(isPlace(null)).toBe(true)
    expect(isPlace({ kind: 'town', name: 'Sampleton', latitude: 1, longitude: 2 })).toBe(true)
    expect(isPlace({ kind: 'town', name: 'Sampleton' })).toBe(false)
    expect(isPlace('x')).toBe(false)
  })
})
