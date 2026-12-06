import { describe, expect, it, vi } from 'vitest'
import {
  createGoogleIntegration,
  googleFailure,
  googleFailures,
} from '../apps/desktop/src/renderer/src/integrations/google/service'
import type { GoogleEventDraft } from '../apps/desktop/src/renderer/src/integrations/google/contracts'

const draft: GoogleEventDraft = {
  summary: 'Design review',
  description: '',
  location: '',
  start: { date: '2026-12-06' },
  end: { date: '2026-12-07' },
}
const target = {
  accountId: 'gmail-account',
  calendarId: 'personal@example.test',
  eventId: 'abcde123',
}

describe('shared Google integration port', () => {
  it('uses native sign-in without passing credentials through the renderer', async () => {
    const connected = {
      mail: { accounts: [], primaryAccountId: 'gmail-account' },
      account: {
        id: 'gmail-account',
        email: 'fixture@example.test',
        capabilities: { mail: true, calendarList: true, calendarRead: true, calendarWrite: true },
      },
    }
    const invoke = vi.fn(async <T>() => connected as T)
    const google = createGoogleIntegration(invoke)
    expect(await google.connect({ loginHint: 'fixture@example.test', remember: false })).toBe(
      connected,
    )
    expect(invoke).toHaveBeenLastCalledWith('google_connect', {
      loginHint: 'fixture@example.test',
      remember: false,
    })
    await google.connect()
    expect(invoke).toHaveBeenLastCalledWith('google_connect', { remember: true })
    await google.cancelConnect()
    expect(invoke).toHaveBeenLastCalledWith('google_cancel_connect')
    await google.disconnect()
    expect(invoke).toHaveBeenLastCalledWith('gmail_disconnect')
  })
  it('preserves identity, sync cursors, create IDs and edit revisions across IPC', async () => {
    const invoke = vi.fn(async <T>() => undefined as T)
    const google = createGoogleIntegration(invoke)
    await google.calendars(target.accountId, 'next-calendar-page')
    await google.events({
      accountId: target.accountId,
      calendarId: target.calendarId,
      syncToken: 'checkpoint',
      pageToken: 'next-page',
    })
    await google.create(target, draft)
    await google.create(target, draft)
    await google.update(target, '"version-1"', draft)
    await google.delete(target, '"version-2"')
    expect(invoke.mock.calls).toEqual([
      ['google_calendar_list', { accountId: target.accountId, pageToken: 'next-calendar-page' }],
      [
        'google_calendar_events',
        {
          accountId: target.accountId,
          calendarId: target.calendarId,
          syncToken: 'checkpoint',
          pageToken: 'next-page',
        },
      ],
      ['google_calendar_create', { ...target, draft }],
      ['google_calendar_create', { ...target, draft }],
      ['google_calendar_update', { ...target, etag: '"version-1"', draft }],
      ['google_calendar_delete', { ...target, etag: '"version-2"' }],
    ])
  })
  it('keeps raw provider errors and secret-bearing objects out of displayed failures', () => {
    expect(googleFailure('conflict')).toBe('conflict')
    expect(googleFailure('sync_expired')).toBe('sync_expired')
    for (const error of [
      '<html>private error</html>',
      'token=private',
      'constructor',
      { access_token: 'private' },
      new Error('private'),
    ]) {
      expect(googleFailure(error)).toBe('provider')
      expect(googleFailures[googleFailure(error)]).not.toContain('private')
    }
  })
})
