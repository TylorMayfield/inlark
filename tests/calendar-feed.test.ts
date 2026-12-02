import { describe, expect, it } from 'vitest'
import { parseFeed } from '../apps/desktop/src/renderer/src/calendar-feed-parser'

const event = (data: string) => 'BEGIN:VEVENT\n' + data + '\nEND:VEVENT'
const feed = (...events: string[]) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events, 'END:VCALENDAR'].join('\r\n')

describe('external calendar display', () => {
  it('supports folded text, exclusive all-day ranges, and location and notes as plain text', () => {
    const { events, limited } = parseFeed(
      feed(
        event(
          'UID:a\nDTSTART;VALUE=DATE:20261202\nDTEND;VALUE=DATE:20261204\nSUMMARY:Festival of\n  Lights\nDESCRIPTION:Bring snacks\\n<script>\nLOCATION:Town Hall',
        ),
      ),
      '2026-12-03',
    )
    expect(limited).toBe(false)
    expect(events).toEqual([
      expect.objectContaining({
        date: '2026-12-02',
        endDate: '2026-12-03',
        title: 'Festival of Lights',
        allDay: true,
        location: 'Town Hall',
        notes: 'Bring snacks\n<script>',
      }),
    ])
  })

  it('expands recurrence with exceptions, cancellations and moved instances', () => {
    const { events, limited } = parseFeed(
      feed(
        event(
          'UID:weekly\nDTSTART;VALUE=DATE:20261202\nDTEND;VALUE=DATE:20261203\nRRULE:FREQ=WEEKLY;COUNT=5\nEXDATE;VALUE=DATE:20261209\nSUMMARY:Studio',
        ),
        event('UID:weekly\nRECURRENCE-ID;VALUE=DATE:20261216\nSTATUS:CANCELLED'),
        event(
          'UID:weekly\nRECURRENCE-ID;VALUE=DATE:20261223\nDTSTART;VALUE=DATE:20261224\nDTEND;VALUE=DATE:20261225\nSUMMARY:Moved studio',
        ),
      ),
      '2026-12-02',
    )
    expect(limited).toBe(false)
    expect(events.map((e) => [e.title, e.date])).toEqual([
      ['Studio', '2026-12-02'],
      ['Moved studio', '2026-12-24'],
      ['Studio', '2026-12-30'],
    ])
  })

  it('converts UTC and preserves floating wall time', () => {
    const { events } = parseFeed(
      feed(
        event('UID:clock\nDTSTART:20261202T230000Z\nDTEND:20261203T010000Z\nSUMMARY:UTC event'),
        event(
          'UID:floating\nDTSTART:20261202T093000\nDTEND:20261202T100000\nSUMMARY:Floating event',
        ),
      ),
      '2026-12-02',
    )
    const local = new Date('2026-12-02T23:00:00Z')
    expect(events[0].start).toBe(String(local.getHours()).padStart(2, '0') + ':00')
    expect(events[1].start).toBe('09:30')
  })

  it('recognizes a provider-defined timezone offset without guessing unsupported ones', () => {
    const zone = [
      'BEGIN:VTIMEZONE',
      'TZID:Custom/Fixed',
      'BEGIN:STANDARD',
      'DTSTART:19700101T000000',
      'TZOFFSETFROM:+0200',
      'TZOFFSETTO:+0200',
      'END:STANDARD',
      'END:VTIMEZONE',
    ].join('\n')
    const { events, limited } = parseFeed(
      feed(
        zone,
        event(
          'UID:fixed\nDTSTART;TZID=Custom/Fixed:20261202T150000\nDTEND;TZID=Custom/Fixed:20261202T160000\nSUMMARY:Fixed zone',
        ),
        event(
          'UID:unknown\nDTSTART;TZID=Missing/Zone:20261202T150000\nDTEND;TZID=Missing/Zone:20261202T160000\nSUMMARY:Unknown zone',
        ),
      ),
      '2026-12-02',
    )
    expect(events).toHaveLength(1)
    expect(events[0].start).toBe(
      String(new Date('2026-12-02T13:00:00Z').getHours()).padStart(2, '0') + ':00',
    )
    expect(limited).toBe(true)
  })

  it('rejects non-calendar payloads and marks bounded recurrences', () => {
    expect(() => parseFeed('<html>Sign-in</html>')).toThrow()
    const { events, limited } = parseFeed(
      feed(
        event(
          'UID:limit\nDTSTART:20261202T090000\nDTEND:20261202T090100\nRRULE:FREQ=MINUTELY\nSUMMARY:Excess',
        ),
      ),
      '2026-12-02',
    )
    expect(events).toHaveLength(1000)
    expect(limited).toBe(true)
  })
})
