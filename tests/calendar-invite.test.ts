import { afterEach, describe, expect, it, vi } from 'vitest'
import { calendarKey, decodeCalendar } from '../apps/desktop/src/renderer/src/calendar'
import { parseFeed } from '../apps/desktop/src/renderer/src/calendar-feed-parser'
import {
  addInvite,
  answerFile,
  inviteState,
  mergeInvites,
  removeInvite,
  type CalendarInvite,
} from '../apps/desktop/src/renderer/src/calendar-invite'
import { parseInvites } from '../apps/desktop/src/renderer/src/calendar-invite-parser'
import { LocalCalendarStore } from '../apps/desktop/src/renderer/src/calendar-store'
import { MailActivity } from '../apps/desktop/src/renderer/src/mail-activity'
import type { NativeSend } from '../apps/desktop/src/renderer/src/native-mail/contracts'
import {
  answerDelay,
  InviteAnswers,
} from '../apps/desktop/src/renderer/src/native-mail/reader/invite-answers'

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

describe('answering emailed invites', () => {
  const account = 'jamie.example@gmail.com'
  const guests =
    'SEQUENCE:3\nATTENDEE;CN=Someone Else;RSVP=TRUE:mailto:else@example.test\nATTENDEE;CN=Jamie;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:jamieexample@gmail.com'
  const asked = (method = 'REQUEST', extra = guests) =>
    parseInvites(file(method, lunch(extra)), today, account)[0]!

  it('writes an answer with only this guest and the organizer’s event', () => {
    const { reply } = asked()
    expect(reply).toMatchObject({ to: 'robin@example.test', from: account })
    const text = answerFile(reply!, 'accepted', new Date('2026-12-02T10:20:30.456Z'))
    const lines = text.replace(/\r\n[ \t]/g, '').split('\r\n')
    expect(lines).toEqual(
      expect.arrayContaining([
        'METHOD:REPLY',
        'UID:lunch@example.test',
        'SEQUENCE:3',
        'DTSTAMP:20261202T102030Z',
        'DTSTART:20261210T120000',
      ]),
    )
    const people = lines.filter((line) => line.startsWith('ATTENDEE'))
    expect(people).toHaveLength(1)
    expect(people[0]).toContain('PARTSTAT=ACCEPTED')
    expect(people[0]).toContain('mailto:jamieexample@gmail.com')
    expect(people[0]).not.toContain('RSVP')
    expect(answerFile(reply!, 'declined')).toContain('PARTSTAT=DECLINED')
  })

  it('names the date when only one date of a series is asked about', () => {
    const { reply } = asked('REQUEST', guests + '\nRECURRENCE-ID:20261210T120000')
    expect(reply!.accepted).toContain('RECURRENCE-ID:20261210T120000')
  })

  it('offers no answer when there is nobody to answer or nothing to answer', () => {
    expect(asked('PUBLISH').reply).toBeUndefined()
    expect(asked('CANCEL').reply).toBeUndefined()
    expect(asked('REQUEST', 'ATTENDEE:mailto:else@example.test').reply).toBeUndefined()
    expect(parseInvites(file('REQUEST', lunch(guests)), today)[0]!.reply).toBeUndefined()
    const own = lunch(guests).replace('robin@example.test', 'jamieexample@gmail.com')
    expect(parseInvites(file('REQUEST', own), today, account)[0]!.reply).toBeUndefined()
  })
})

describe('sending answers', () => {
  const account = 'jamie@example.test'
  const invite = (sequence = 0) =>
    parseInvites(
      file('REQUEST', lunch(`SEQUENCE:${sequence}\nATTENDEE:mailto:${account}`)),
      today,
      account,
    )[0]!
  function setup(result: () => Promise<NativeSend>) {
    vi.useFakeTimers()
    const values = new Map<string, string>()
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
    }
    const answerInvite = vi.fn(result)
    const activity = new MailActivity()
    const answers = new InviteAnswers(() => storage)
    const restore = vi.fn()
    const send = () =>
      answers.send({
        gmail: { answerInvite },
        activity,
        accountId: 'a',
        invite: invite(),
        answer: 'accepted',
        restore,
      })
    return { answers, activity, answerInvite, restore, send, storage }
  }
  afterEach(() => void vi.useRealTimers())
  const submitted = async (): Promise<NativeSend> => ({
    status: 'submitted',
    emailId: null,
    sentCopy: 'unknown',
  })

  it('answers from one account while showing progress in the mailbox on screen', async () => {
    const { answers, activity, answerInvite } = setup(submitted)
    answers.send({
      gmail: { answerInvite },
      activity,
      accountId: 'a',
      mailbox: 'all',
      invite: invite(),
      answer: 'accepted',
    })
    expect(activity.getSnapshot()[0]).toMatchObject({ accountId: 'all' })
    await vi.runAllTimersAsync()
    expect((answerInvite.mock.calls[0] as unknown[])[0]).toBe('a')
  })

  it('waits, sends once, and remembers the answer until the organizer asks again', async () => {
    const { answers, answerInvite, send, storage, activity } = setup(submitted)
    send()
    send()
    expect(answerInvite).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(answerDelay)
    expect(answerInvite).toHaveBeenCalledTimes(1)
    expect(answerInvite.mock.calls[0]!.slice(0, 3)).toEqual([
      'a',
      'robin@example.test',
      'Accepted: Lunch',
    ])
    expect(activity.getSnapshot()[0]).toMatchObject({ state: 'success' })
    const later = new InviteAnswers(() => storage)
    expect(later.state('a', invite())).toMatchObject({ answer: 'accepted', current: true })
    expect(later.state('a', invite(1))).toMatchObject({ current: false })
    expect(later.state('b', invite())).toBeUndefined()
    expect(answers.state('a', invite())?.sending).toBeUndefined()
  })

  it('sends nothing after undo and puts the calendar back', async () => {
    const { answers, activity, answerInvite, restore, send } = setup(submitted)
    send()
    activity.undoLatest('a')
    await vi.advanceTimersByTimeAsync(answerDelay * 2)
    expect(answerInvite).not.toHaveBeenCalled()
    expect(restore).toHaveBeenCalledTimes(1)
    expect(answers.state('a', invite())).toBeUndefined()
    expect(activity.getSnapshot()).toEqual([])
  })

  it.each([
    ['rejected', async () => ({ status: 'rejected', reason: '' }) as NativeSend, 'wasn’t sent'],
    ['uncertain', async () => ({ status: 'uncertain', reason: '' }) as NativeSend, 'may not have'],
    ['failed', () => Promise.reject(new Error('offline')), 'wasn’t sent'],
  ])('never records a %s answer as given', async (_name, result, text) => {
    const { answers, activity, answerInvite, send } = setup(result)
    send()
    await vi.advanceTimersByTimeAsync(answerDelay * 3)
    expect(answerInvite).toHaveBeenCalledTimes(1)
    expect(answers.state('a', invite())).toBeUndefined()
    expect(activity.getSnapshot()[0]).toMatchObject({ state: 'error' })
    expect(activity.getSnapshot()[0]!.text).toContain(text)
  })
})
