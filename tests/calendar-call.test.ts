import { describe, expect, it } from 'vitest'
import { decodeCalendar, type CalendarEvent } from '../apps/desktop/src/renderer/src/calendar'
import {
  callIsOn,
  eventCall,
  findCall,
  locationLabel,
} from '../apps/desktop/src/renderer/src/calendar-call'
import { parseFeed } from '../apps/desktop/src/renderer/src/calendar-feed-parser'
import { inviteState } from '../apps/desktop/src/renderer/src/calendar-invite'
import { parseInvites } from '../apps/desktop/src/renderer/src/calendar-invite-parser'

const meet = 'https://meet.google.com/abc-defg-hij'
const zoom = 'https://example.zoom.us/j/1234567890?pwd=sample'
const event: CalendarEvent = {
  id: 'one',
  title: 'Planning',
  date: '2026-12-02',
  endDate: '2026-12-02',
  allDay: false,
  start: '09:00',
  end: '10:00',
  location: '',
  notes: '',
}
const file = (extra: string, method = '') =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    ...(method ? ['METHOD:' + method] : []),
    'BEGIN:VEVENT',
    'UID:call@example.test',
    'DTSTART:20261202T090000',
    'DTEND:20261202T100000',
    'SUMMARY:Planning',
    ...extra.split('\n'),
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n')
const parsed = (extra: string) => parseFeed(file(extra), '2026-12-02').events[0]!

describe('finding a meeting’s call', () => {
  it.each([
    [meet, 'Google Meet', meet],
    [`Join Zoom Meeting: ${zoom}.`, 'Zoom', zoom],
    [
      'Join: <https://teams.microsoft.com/l/meetup-join/19%3ameeting_sample/0?context=x>',
      'Microsoft Teams',
      'https://teams.microsoft.com/l/meetup-join/19%3ameeting_sample/0?context=x',
    ],
    [
      'https://teams.microsoft.com/meet/123456?p=sample',
      'Microsoft Teams',
      'https://teams.microsoft.com/meet/123456?p=sample',
    ],
    ['https://example.webex.com/meet/room', 'Webex', 'https://example.webex.com/meet/room'],
    [
      `<a href="https://example.zoom.us/j/1?a=b&amp;pwd=c">Join</a>`,
      'Zoom',
      'https://example.zoom.us/j/1?a=b&pwd=c',
    ],
    [
      `https://nam01.safelinks.protection.outlook.com/?url=${encodeURIComponent(zoom)}&data=x`,
      'Zoom',
      zoom,
    ],
  ])('reads %s', (text, provider, url) => {
    expect(findCall(text)).toEqual({ provider, url })
  })

  it.each([
    'https://meet.google.com/',
    'https://support.google.com/meet/answer/1',
    'https://example.zoom.us/u/abc',
    'https://teams.microsoft.com/meetingOptions/?organizerId=x',
    'https://zoom.us.example.test/j/1',
    'https://notzoom.us/j/1',
    'http://zoom.us/j/1',
    'https://example.test/agenda',
  ])('does not offer %s as a call', (text) => {
    expect(findCall(text)).toBeUndefined()
  })

  it('skips dial-in and help links that come before the call', () => {
    expect(findCall(`https://example.zoom.us/u/abc then ${zoom}`)?.url).toBe(zoom)
  })

  it('follows an edited location over the link the invitation came with', () => {
    expect(eventCall({ ...event, call: meet })?.url).toBe(meet)
    expect(eventCall({ ...event, call: meet, location: zoom })?.url).toBe(zoom)
    expect(eventCall({ ...event, call: meet, notes: zoom })?.url).toBe(meet)
  })

  it('names a location that is only a link, and leaves other places alone', () => {
    expect(locationLabel(meet)).toBe('Google Meet')
    expect(locationLabel('Room 4')).toBe('Room 4')
    expect(locationLabel(`Room 4 or ${meet}`)).toBe(`Room 4 or ${meet}`)
  })
})

describe('calls in calendar files', () => {
  it('reads each calendar’s own field', () => {
    expect(eventCall(parsed('X-GOOGLE-CONFERENCE:' + meet))?.url).toBe(meet)
    expect(eventCall(parsed('CONFERENCE;VALUE=URI;FEATURE=VIDEO:' + zoom))?.url).toBe(zoom)
    expect(
      eventCall(parsed('X-MICROSOFT-SKYPETEAMSMEETINGURL:https://teams.microsoft.com/meet/1'))?.url,
    ).toBe('https://teams.microsoft.com/meet/1')
    expect(eventCall(parsed('CONFERENCE;VALUE=URI:https://calls.example.test/room'))).toEqual({
      provider: '',
      url: 'https://calls.example.test/room',
    })
    expect(eventCall(parsed('CONFERENCE;VALUE=URI:tel:+15550100'))).toBeUndefined()
  })

  it('keeps a link that long notes would cut off, and repeats nothing already visible', () => {
    const long = parsed('DESCRIPTION:' + 'Agenda. '.repeat(200) + zoom)
    expect(long.notes).not.toContain('zoom')
    expect(eventCall(long)?.url).toBe(zoom)
    expect(decodeCalendar(JSON.stringify([long]))).toEqual([long])
    expect(parsed('LOCATION:' + zoom).call).toBeUndefined()
  })

  it('does not use half a link where the notes were cut', () => {
    const cut = parsed('DESCRIPTION:' + 'x'.repeat(970) + ' ' + zoom)
    expect(eventCall(cut)?.url).toBe(zoom)
  })

  it('opens the whole link when it is too long for the location', () => {
    const teams =
      'https://teams.microsoft.com/l/meetup-join/19%3ameeting_' + 'a'.repeat(200) + '/0?context=x'
    const cut = parsed('LOCATION:' + teams)
    expect(cut.location).not.toBe(teams)
    expect(eventCall(cut)?.url).toBe(teams)
    expect(locationLabel(cut.location)).toBe('Microsoft Teams')
    expect(eventCall({ ...cut, call: undefined })).toBeUndefined()
  })

  it('treats a new call link in an updated invite as a change', () => {
    const read = (extra: string) => parseInvites(file(extra, 'REQUEST'), '2026-12-02')[0]!
    const first = read('SEQUENCE:0\nX-GOOGLE-CONFERENCE:' + meet)
    const next = read('SEQUENCE:1\nX-GOOGLE-CONFERENCE:https://meet.google.com/xyz-abcd-efg')
    expect(inviteState(next, first.events, '2026-12-02')).toBe('update')
  })

  it('rejects a damaged saved link', () => {
    expect(() => decodeCalendar(JSON.stringify([{ ...event, call: 4 }]))).toThrow()
  })
})

describe('when a call is on', () => {
  it('starts ten minutes early and stops at the end', () => {
    const at = (time: string) => callIsOn(event, new Date(`2026-12-02T${time}`))
    expect([at('08:49'), at('08:50'), at('09:59'), at('10:00')]).toEqual([false, true, true, false])
    expect(callIsOn({ ...event, allDay: true, start: '', end: '' }, new Date())).toBe(false)
  })
})
