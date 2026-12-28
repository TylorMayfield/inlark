import { describe, expect, it } from 'vitest'
import { calendarKey, decodeCalendar } from '../apps/desktop/src/renderer/src/calendar'
import { parseFeed } from '../apps/desktop/src/renderer/src/calendar-feed-parser'
import {
  addInvite,
  inviteState,
  mergeInvites,
  removeInvite,
  type CalendarInvite,
} from '../apps/desktop/src/renderer/src/calendar-invite'
import { parseInvites } from '../apps/desktop/src/renderer/src/calendar-invite-parser'
import { LocalCalendarStore } from '../apps/desktop/src/renderer/src/calendar-store'

const today = '2026-12-02'
const file = (method: string, ...events: string[]) =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    ...(method ? ['METHOD:' + method] : []),
    ...events.flatMap((event) => ['BEGIN:VEVENT', ...event.split('\n'), 'END:VEVENT']),
    'END:VCALENDAR',
  ].join('\r\n')
const lunch = (extra = 'SEQUENCE:0', start = '20261210T120000', end = '20261210T130000') =>
  `UID:lunch@example.test\nDTSTAMP:20261201T000000Z\nDTSTART:${start}\nDTEND:${end}\nSUMMARY:Lunch\nLOCATION:Cafe\nORGANIZER;CN=Robin Example:mailto:robin@example.test\n${extra}`
const read = (data: string, day = today): CalendarInvite => {
  const invites = parseInvites(data, day)
  expect(invites).toHaveLength(1)
  return invites[0]!
}
function calendar() {
  const saved = new Map<string, string>()
  return new LocalCalendarStore(
    {
      getItem: (key) => saved.get(key) ?? null,
      setItem: (key, value) => void saved.set(key, value),
    },
    calendarKey,
  )
}
const state = (store: LocalCalendarStore, invite: CalendarInvite, day = today) =>
  inviteState(invite, store.getSnapshot().events, day)

describe('reading emailed invites', () => {
  it('reads what, when, where and who', () => {
    const invite = read(file('REQUEST', lunch()))
    expect(invite).toMatchObject({
      title: 'Lunch',
      organizer: 'Robin Example',
      asksForReply: true,
      cancelled: false,
      repeats: '',
      ended: false,
    })
    expect(invite.events).toEqual([
      expect.objectContaining({
        date: '2026-12-10',
        start: '12:00',
        end: '13:00',
        location: 'Cafe',
      }),
    ])
  })

  it('leaves out answers from guests', () => {
    expect(parseInvites(file('REPLY', lunch()), today)).toEqual([])
    expect(parseInvites(file('COUNTER', lunch()), today)).toEqual([])
  })

  it('reads bookings without a method or an ID, and dates years away', () => {
    const invite = read(file('', 'DTSTART;VALUE=DATE:20310601\nSUMMARY:Wedding'))
    expect(invite.asksForReply).toBe(false)
    expect(invite.events[0]).toMatchObject({
      date: '2031-06-01',
      endDate: '2031-06-01',
      allDay: true,
    })
    expect(read(file('', 'DTSTART;VALUE=DATE:20310601\nSUMMARY:Wedding')).key).toBe(invite.key)
  })

  it('uses this device’s time zones when the file names one without describing it', () => {
    for (const [start, instant] of [
      ['20261210T120000', '2026-12-10T17:00:00Z'],
      ['20270710T120000', '2027-07-10T16:00:00Z'],
      // The hour after New York's clocks change.
      ['20270314T033000', '2027-03-14T07:30:00Z'],
      ['20271107T023000', '2027-11-07T07:30:00Z'],
    ]) {
      const [event] = read(
        file(
          'REQUEST',
          `UID:zone\nDTSTART;TZID=America/New_York:${start}\nDURATION:PT1H\nSUMMARY:Call`,
        ),
      ).events
      expect(new Date(`${event!.date}T${event!.start}`).toISOString()).toBe(
        new Date(instant).toISOString(),
      )
    }
  })

  it('does not guess the time of an unknown zone', () => {
    const invite = read(
      file('REQUEST', 'UID:zone\nDTSTART;TZID=Nowhere/Land:20261210T120000\nSUMMARY:Call'),
    )
    expect(invite.events).toEqual([])
    expect(inviteState(invite, [], today)).toBe('unreadable')
  })

  it('takes a year of a repeating event, starting today', () => {
    const invite = read(
      file(
        'REQUEST',
        'UID:weekly\nDTSTART:20250101T090000\nDTEND:20250101T093000\nRRULE:FREQ=WEEKLY\nSUMMARY:Standup',
      ),
    )
    expect(invite.repeats).toBe('weekly')
    expect(invite.events[0]!.date).toBe('2026-12-02')
    expect(invite.events).toHaveLength(53)
    expect(
      read(file('', 'UID:d\nDTSTART;VALUE=DATE:20261202\nRRULE:FREQ=DAILY;INTERVAL=2\nSUMMARY:X')),
    ).toMatchObject({ repeats: 'every 2 days', events: { length: 100 } })
  })

  it('recognizes the same event in a subscribed calendar', () => {
    const invite = read(file('REQUEST', lunch()))
    expect(parseFeed(file('PUBLISH', lunch()), today).events[0]!.id).toBe(invite.feedId)
  })

  it('shows an event once when the email carries it twice', () => {
    const first = read(file('REQUEST', lunch()))
    const second = read(file('REQUEST', lunch('SEQUENCE:1')))
    expect(mergeInvites([first, second])).toEqual([second])
  })
})

describe('saving emailed invites', () => {
  it('adds once, survives a restart, and removes', () => {
    const store = calendar()
    const invite = read(file('REQUEST', lunch()))
    expect(state(store, invite)).toBe('new')
    addInvite(store, invite, today)
    addInvite(store, invite, today)
    expect(state(store, invite)).toBe('added')
    expect(decodeCalendar(store.getSnapshot().raw)).toHaveLength(1)
    const undo = removeInvite(store, invite, today)
    expect(state(store, invite)).toBe('new')
    undo()
    expect(state(store, invite)).toBe('added')
  })

  it('moves the saved event for a new version, and an older email cannot move it back', () => {
    const store = calendar()
    const first = read(file('REQUEST', lunch()))
    const moved = read(file('REQUEST', lunch('SEQUENCE:1', '20261211T150000', '20261211T160000')))
    addInvite(store, first, today)
    expect(state(store, moved)).toBe('update')
    const undo = addInvite(store, moved, today)
    expect(store.getSnapshot().events).toEqual([
      expect.objectContaining({ date: '2026-12-11', start: '15:00' }),
    ])
    expect(state(store, first)).toBe('older')
    addInvite(store, first, today)
    expect(store.getSnapshot().events).toHaveLength(1)
    expect(store.getSnapshot().events[0]!.date).toBe('2026-12-11')
    undo()
    expect(store.getSnapshot().events[0]!.date).toBe('2026-12-10')
  })

  it('keeps the person’s own edits', () => {
    const store = calendar()
    const invite = read(file('REQUEST', lunch()))
    addInvite(store, invite, today)
    const { events, raw } = store.getSnapshot()
    store.save([{ ...events[0]!, notes: 'Bring the plans' }], raw)
    expect(state(store, invite)).toBe('added')
  })

  it('does not undo over a later change', () => {
    const store = calendar()
    const invite = read(file('REQUEST', lunch()))
    const undo = addInvite(store, invite, today)
    const { events, raw } = store.getSnapshot()
    store.save([{ ...events[0]!, title: 'Late lunch' }], raw)
    expect(undo).toThrow()
    expect(store.getSnapshot().events[0]!.title).toBe('Late lunch')
  })

  it('offers to remove a canceled event', () => {
    const store = calendar()
    const cancel = read(file('CANCEL', lunch('SEQUENCE:1\nSTATUS:CANCELLED')))
    expect(state(store, cancel)).toBe('cancelled')
    expect(cancel.events).toHaveLength(1)
    addInvite(store, read(file('REQUEST', lunch())), today)
    removeInvite(store, cancel, today)
    expect(store.getSnapshot().events).toEqual([])
  })

  it('changes or cancels one date of a series and leaves the rest', () => {
    const store = calendar()
    const series = read(
      file(
        'REQUEST',
        'UID:series\nDTSTART:20261203T090000\nDTEND:20261203T100000\nRRULE:FREQ=WEEKLY;COUNT=4\nSUMMARY:Class',
      ),
    )
    addInvite(store, series, today)
    const dates = () =>
      store
        .getSnapshot()
        .events.map((event) => event.date)
        .sort()
    expect(dates()).toEqual(['2026-12-03', '2026-12-10', '2026-12-17', '2026-12-24'])
    const moved = read(
      file(
        'REQUEST',
        'UID:series\nRECURRENCE-ID:20261210T090000\nSEQUENCE:1\nDTSTART:20261211T090000\nDTEND:20261211T100000\nSUMMARY:Class',
      ),
    )
    expect(state(store, moved)).toBe('update')
    addInvite(store, moved, today)
    expect(dates()).toEqual(['2026-12-03', '2026-12-11', '2026-12-17', '2026-12-24'])
    expect(state(store, series)).toBe('added')
    const cancel = read(
      file('CANCEL', 'UID:series\nRECURRENCE-ID:20261217T090000\nSEQUENCE:1\nSUMMARY:Class'),
    )
    removeInvite(store, cancel, today)
    expect(dates()).toEqual(['2026-12-03', '2026-12-11', '2026-12-24'])
    // Canceling the whole series later keeps the dates that already took place.
    const ended = read(
      file(
        'CANCEL',
        'UID:series\nSEQUENCE:2\nDTSTART:20261203T090000\nDTEND:20261203T100000\nRRULE:FREQ=WEEKLY;COUNT=4\nSUMMARY:Class',
      ),
      '2026-12-05',
    )
    removeInvite(store, ended, '2026-12-05')
    expect(dates()).toEqual(['2026-12-03'])
  })

  it('does not offer events that are over', () => {
    const invite = read(file('REQUEST', lunch()), '2027-01-05')
    expect(state(calendar(), invite, '2027-01-05')).toBe('ended')
  })
})
