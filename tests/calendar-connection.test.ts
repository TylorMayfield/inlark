import { describe, expect, it } from 'vitest'
import {
  calendarConnectionStatus,
  googleCalendarSettingsUrl,
} from '../apps/desktop/src/renderer/src/calendar-connection'

const base = {
  available: true,
  ready: true,
  busy: false,
  problem: '',
  feeds: [{ id: 'family', name: 'Family' }],
  cache: { family: { time: Date.now() } },
  errors: {},
}

describe('calendar connection feedback', () => {
  it('explains separate Calendar access when mail is signed in without a subscription', () => {
    const status = calendarConnectionStatus({ ...base, feeds: [], cache: {} })
    expect(status.tone).toBe('idle')
    expect(status.title).toContain('isn’t connected')
    expect(status.detail).toContain('Gmail sign-in connects mail only')
  })

  it('does not call a saved subscription synced until it has an event snapshot', () => {
    expect(calendarConnectionStatus({ ...base, cache: {} }).tone).toBe('idle')
    expect(calendarConnectionStatus(base).tone).toBe('success')
    expect(
      calendarConnectionStatus({ ...base, feeds: [...base.feeds, { id: 'work', name: 'Work' }] })
        .tone,
    ).toBe('idle')
  })

  it('keeps connection failures visible even when cached events exist', () => {
    expect(
      calendarConnectionStatus({ ...base, errors: { family: 'Could not refresh.' } }).tone,
    ).toBe('error')
    expect(
      calendarConnectionStatus({ ...base, ready: false, problem: 'Could not read subscriptions.' })
        .tone,
    ).toBe('error')
  })

  it('distinguishes initial checks, background refresh, and browser previews', () => {
    expect(calendarConnectionStatus({ ...base, ready: false }).title).toContain('Checking')
    expect(calendarConnectionStatus({ ...base, busy: true }).title).toContain('Refreshing')
    expect(calendarConnectionStatus({ ...base, available: false }).title).toContain('desktop app')
  })

  it('opens fixed Google settings with the connected mail account as an encoded hint', () => {
    const url = new URL(googleCalendarSettingsUrl('  person+calendar@example.test  '))
    expect(url.origin).toBe('https://calendar.google.com')
    expect(url.pathname).toBe('/calendar/r/settings')
    expect(url.searchParams.get('authuser')).toBe('person+calendar@example.test')
    expect(new URL(googleCalendarSettingsUrl()).search).toBe('')
  })
})
