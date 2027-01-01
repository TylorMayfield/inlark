import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe as group, expect, it, vi } from 'vitest'

const hooks = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('../apps/desktop/node_modules/@tauri-apps/api/core', () => ({ invoke: hooks.invoke }))

import { known, labelOf } from '../apps/desktop/src/renderer/src/event-log/catalog'
import type { LogEvent } from '../apps/desktop/src/renderer/src/event-log/contracts'
import {
  byDay,
  duration,
  filtered,
  merge,
  report,
} from '../apps/desktop/src/renderer/src/event-log/model'
import { describe, describeMistake } from '../apps/desktop/src/renderer/src/event-log/record'

const root = resolve(import.meta.dirname, '..')
const renderer = resolve(root, 'apps/desktop/src/renderer/src')
const event = (id: number, more: Partial<LogEvent> = {}): LogEvent => ({
  id,
  at: id * 1000,
  since: id * 1000,
  what: 'gmail_archive',
  state: 'done',
  times: 1,
  ...more,
})

group('what the activity log covers', () => {
  it('has a name for every command', () => {
    const build = readFileSync(resolve(root, 'apps/desktop/src-tauri/build.rs'), 'utf8')
    const commands = [...build.matchAll(/^\s+"(\w+)",$/gm)].map((match) => match[1])
    expect(commands).toContain('gmail_archive')
    expect(commands.filter((name) => !known(name) && !name.startsWith('event_log_'))).toEqual([])
  })

  it('sees every command, because no screen calls one directly', () => {
    const direct = readdirSync(renderer, { recursive: true, encoding: 'utf8' })
      .filter((name) => /\.tsx?$/.test(name) && !/^event-log[\\/]invoke\.ts$/.test(name))
      .filter((name) =>
        /import \{[^}]*\binvoke\b[^}]*\} from '@tauri-apps\/api\/core'/.test(
          readFileSync(resolve(renderer, name), 'utf8'),
        ),
      )
    expect(direct).toEqual([])
  })
})

group('describing a command', () => {
  it('keeps counts and ticket numbers, and nothing that was said', () => {
    const args = { accountId: 'gmail-0123456789', search: 'from:dana secret plan' }
    const result = { emails: [{ subject: 'Secret plan' }, { subject: 'Hello' }], total: 2 }
    const entry = describe('gmail_email_query', args, { result }, 1000, 1250)
    expect(entry).toMatchObject({ state: 'done', ms: 250, detail: '2 emails', routine: true })
    expect(JSON.stringify(entry)).not.toMatch(/secret|dana|hello/i)
    expect(
      describe('jira_link', { key: 'SHOP-1', other: 'SHOP-2', kind: 'Blocks' }, {}, 0, 1)?.detail,
    ).toBe('SHOP-1, SHOP-2')
    expect(describe('jira_comment', { key: 'SHOP-1', parts: ['Hi'] }, {}, 0, 1)?.detail).toBe(
      'SHOP-1',
    )
    // The shape alone isn't enough: a search for SHOP-1 in mail stays private.
    expect(describe('gmail_saved_search', { search: 'SHOP-1' }, {}, 0, 1)?.detail).toBeUndefined()
  })

  it('gives the reason for failures, also when a command answers with one', () => {
    const failed = (error: unknown) =>
      describe('jira_ticket', { key: 'SHOP-1' }, { error, failed: true }, 0, 1)
    expect(failed('Offline')).toMatchObject({ state: 'failed', reason: 'Offline' })
    expect(failed({ kind: 'network', message: 'Lost' })?.reason).toBe('Lost')
    expect(failed(undefined)?.reason).toBe('No reason was given.')
    const result = { status: 'rejected', reason: 'Gmail rejected it.' }
    expect(describe('gmail_send', {}, { result }, 0, 1)).toMatchObject({
      state: 'failed',
      reason: 'Gmail rejected it.',
    })
  })

  it('mentions quiet commands only when they fail', () => {
    expect(describe('spotify_player', {}, { result: {} }, 0, 1)).toBeUndefined()
    expect(describe('spotify_player', {}, { error: 'No', failed: true }, 0, 1)?.state).toBe(
      'failed',
    )
  })

  it('never repeats data that a mistake quotes', () => {
    const json = new SyntaxError('Unexpected token H, "Hello Dana" is not valid JSON')
    expect(describeMistake('screen_error', json, 1)?.reason).toBe('SyntaxError')
    const type = new TypeError("undefined is not an object (evaluating 'mail.subject')")
    type.stack = 'open@http://localhost/assets/MailWorkspace-Dk3xA1b2.js:12:345'
    expect(describeMistake('screen_error', type, 1)).toMatchObject({
      reason: 'TypeError: undefined is not an object (evaluating mail.subject)',
      detail: 'MailWorkspace 12:345',
    })
    expect(describeMistake('screen_error', 'Offline', 1)).toBeUndefined()
    expect(describeMistake('screen_error', new DOMException('', 'AbortError'), 1)).toBeUndefined()
  })
})

group('calling through the log', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} })
    hooks.invoke.mockReset()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('passes commands on unchanged and writes them down together', async () => {
    const { eventLogServices, invoke } =
      await import('../apps/desktop/src/renderer/src/event-log/invoke')
    const answer = { tickets: [1] }
    let finish!: (value: unknown) => void
    hooks.invoke.mockImplementation((command: string) => {
      if (command === 'jira_tickets') return new Promise((resolve) => (finish = resolve))
      return command === 'gmail_archive' ? Promise.reject('Offline') : Promise.resolve()
    })
    const loading = invoke('jira_tickets', { query: {} })
    expect(eventLogServices.running()).toMatchObject([{ what: 'jira_tickets' }])
    finish(answer)
    expect(await loading).toBe(answer)
    await expect(invoke('gmail_archive', { accountId: 'a' })).rejects.toBe('Offline')
    expect(eventLogServices.running()).toEqual([])
    await vi.advanceTimersByTimeAsync(300)
    const written = hooks.invoke.mock.calls.filter(([name]) => name === 'event_log_record')
    expect(written).toHaveLength(1)
    expect(written[0][1].events).toMatchObject([
      { what: 'jira_tickets', state: 'done', detail: '1 ticket' },
      { what: 'gmail_archive', state: 'failed', reason: 'Offline' },
    ])
  })
})

group('reading the log', () => {
  it('merges changes, drops what is gone and keeps the newest first', () => {
    const known = [event(3), event(2), event(1)]
    const next = merge(known, { events: [event(2, { at: 9000, times: 2 })], oldest: 2, rev: 4 })
    expect(next.map(({ id, times }) => [id, times])).toEqual([
      [2, 2],
      [3, 1],
    ])
  })

  it('filters by area and problems', () => {
    const events = [
      event(1),
      event(2, { what: 'jira_ticket', state: 'failed' }),
      event(3, { state: 'retrying' }),
    ]
    const ids = (area: 'all' | 'jira' | 'mail', problems: boolean) =>
      filtered(events, { area, problems }).map(({ id }) => id)
    expect(ids('all', true)).toEqual([2, 3])
    expect(ids('mail', false)).toEqual([1, 3])
    expect(ids('jira', true)).toEqual([2])
  })

  it('groups by day', () => {
    const now = new Date(2027, 0, 2, 12).getTime()
    const at = (day: number, month = 0) => new Date(month ? 2026 : 2027, month, day, 9).getTime()
    const days = byDay(
      [
        event(4, { at: at(2) }),
        event(3, { at: at(2) }),
        event(2, { at: at(1) }),
        event(1, { at: at(31, 11) }),
      ],
      now,
    )
    expect(days.map(({ events }) => events.length)).toEqual([2, 1, 1])
    expect(days.slice(0, 2).map(({ label }) => label)).toEqual(['Today', 'Yesterday'])
  })

  it('reports accounts by number', () => {
    const events = [
      event(3, { what: 'app_start', state: 'noted', detail: 'Version 2027.101.1' }),
      event(2, {
        account: 'bbbbbb',
        state: 'failed',
        reason: 'Gmail…',
        cause: 'No answer in time.',
        ms: 108_000,
      }),
      event(1, { account: 'aaaaaa' }),
    ]
    const text = report(filtered(events, { area: 'mail', problems: true }), events, 5000)
    expect(text).toContain('Version 2027.101.1')
    expect(text).toContain('account 2 | 1 min 48 s | Gmail… | No answer in time.')
    expect(text).not.toContain('bbbbbb')
  })

  it('shows durations simply', () => {
    expect([40, 1240, 59_960, 108_000].map(duration)).toEqual([
      '40 ms',
      '1.2 s',
      '1 min 0 s',
      '1 min 48 s',
    ])
    expect(labelOf('something_new')).toBe('something new')
  })
})
