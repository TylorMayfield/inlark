import { afterEach, describe, expect, it, vi } from 'vitest'
import { combineMailAccounts } from '../apps/desktop/src/renderer/src/native-mail/accounts/combined-accounts'
import { withAccount } from '../apps/desktop/src/renderer/src/native-mail/combined-ids'
import type {
  NativeMessage,
  SavedMailAccount,
  SavedMailStatus,
} from '../apps/desktop/src/renderer/src/native-mail/contracts'
import { savedQuery } from '../apps/desktop/src/renderer/src/native-mail/search/saved-search'
import { savedMailReach } from '../apps/desktop/src/renderer/src/native-mail/search/useSavedMail'
import { createNativeMailServices } from '../apps/desktop/src/renderer/src/native-mail/services'
import { savedMailSummary } from '../apps/desktop/src/renderer/src/native-mail/settings/SavedMailSetting'
import {
  NativeMailCache,
  nativeMailKeys,
  savedSearchPrefix,
} from '../apps/desktop/src/renderer/src/native-mail-cache'
import { buildGmailSearch, emptyGmailFilters } from '../apps/desktop/src/renderer/src/gmail-search'

const now = new Date('2026-12-31T12:00:00Z')
const any = (...texts: string[]) => ({ any: texts.map((text) => ({ field: 'any', text })) })

describe('a search the copy on this device can answer', () => {
  it('needs every word, whatever else is typed around them', () => {
    expect(savedQuery('lease  renewal')).toEqual({ all: [any('lease'), any('renewal')] })
    expect(savedQuery('lease AND (renewal draft)')).toEqual({
      all: [any('lease'), any('renewal'), any('draft')],
    })
    expect(savedQuery('re: https://a.example/b')).toEqual({
      all: [any('re:'), any('https://a.example/b')],
    })
  })

  it('understands phrases, choices, exclusions and fields', () => {
    expect(savedQuery('"signed lease" -draft')).toEqual({
      all: [
        { any: [{ field: 'any', text: 'signed lease', exact: true }] },
        { ...any('draft'), not: true },
      ],
    })
    expect(savedQuery('red OR blue OR green car')).toEqual({
      all: [any('red', 'blue', 'green'), any('car')],
    })
    expect(savedQuery('from:sam to:(ana OR bo) -from:(x OR y)')).toEqual({
      all: [
        { any: [{ field: 'from', text: 'sam' }] },
        {
          any: [
            { field: 'to', text: 'ana' },
            { field: 'to', text: 'bo' },
          ],
        },
        {
          any: [
            { field: 'from', text: 'x' },
            { field: 'from', text: 'y' },
          ],
          not: true,
        },
      ],
    })
  })

  it('understands dates and states', () => {
    expect(savedQuery('newer_than:7d has:attachment is:unread', now)).toEqual({
      all: [],
      after: now.valueOf() / 1000 - 7 * 86_400,
      attachment: true,
      read: false,
    })
    expect(savedQuery('tax before:2026/01/01 -is:starred', now)).toEqual({
      all: [any('tax')],
      before: new Date(2026, 0, 1).valueOf() / 1000,
      starred: false,
    })
  })

  it('answers everything the search filters can ask for', () => {
    const built = buildGmailSearch('lease renewal', {
      ...emptyGmailFilters,
      sender: 'example.com',
      age: '1y',
      attachment: true,
      person: { name: 'Priya', email: 'priya@example.com' },
    })
    expect(savedQuery(built, now)).toMatchObject({
      all: [
        any('lease'),
        any('renewal'),
        {
          any: ['from', 'to', 'to'].map((field) => ({ field, text: 'priya@example.com' })),
        },
        { any: [{ field: 'from', text: 'example.com' }] },
      ],
      attachment: true,
    })
  })

  it('leaves to Gmail what only Gmail knows', () => {
    for (const text of [
      'label:work lease',
      'in:trash lease',
      '-in:inbox',
      'from:me lease',
      'larger:5M',
      '{red blue}',
      'has:drive',
      'red OR is:unread',
      'is:unread OR red',
      'red OR (blue green)',
      '-(red blue)',
      'newer_than:soon',
      'lease)',
      '',
      '   ',
    ])
      expect(savedQuery(text), text).toBeUndefined()
  })

  it('copes with every stage of typing something longer', () => {
    const text = '(red OR "blue sky") -from:"a b" subject:(x y) {'
    for (let length = 1; length <= text.length; length++) savedQuery(text.slice(0, length))
    expect(savedQuery('red OR')).toEqual({ all: [any('red')] })
    expect(savedQuery('red from:')).toEqual({ all: [any('red')] })
    expect(savedQuery('(red')).toEqual({ all: [any('red')] })
    expect(savedQuery('"red sk')).toEqual({
      all: [{ any: [{ field: 'any', text: 'red sk', exact: true }] }],
    })
  })
})

const copy = (accountId: string, change: Partial<SavedMailAccount> = {}): SavedMailAccount => ({
  accountId,
  phase: 'ready',
  saved: 1200,
  remaining: 0,
  whole: true,
  bytes: 21_000_000,
  ...change,
})
const status = (...accounts: SavedMailAccount[]): SavedMailStatus => ({ enabled: true, accounts })

describe('the copy of mail on this device', () => {
  it('is only searched when every account on screen has one', () => {
    expect(savedMailReach(undefined, ['a'])).toBe('none')
    expect(savedMailReach({ ...status(copy('a')), enabled: false }, ['a'])).toBe('none')
    expect(savedMailReach(status(copy('a')), ['a', 'b'])).toBe('none')
    expect(savedMailReach(status(copy('a'), copy('b', { saved: 0 })), ['a', 'b'])).toBe('none')
    expect(savedMailReach(status(copy('a'), copy('b', { whole: false })), ['a', 'b'])).toBe('part')
    expect(savedMailReach(status(copy('a'), copy('b')), ['a', 'b'])).toBe('whole')
    // Offline, what is saved still counts.
    expect(savedMailReach(status(copy('a', { phase: 'waiting' })), ['a'])).toBe('whole')
  })

  it('says how much is saved, and why it stopped', () => {
    expect(savedMailSummary(status(copy('a'), copy('b')))).toBe('2,400 emails, 42 MB.')
    expect(savedMailSummary(status(copy('a', { phase: 'working', remaining: 3100 })))).toBe(
      '1,200 emails, 21 MB. Saving 3,100 more.',
    )
    expect(savedMailSummary(status(copy('a', { phase: 'limited', remaining: 9 })))).toContain(
      'continues tomorrow',
    )
    expect(savedMailSummary(status(copy('a', { phase: 'disk_full', remaining: 9 })))).toContain(
      'almost full',
    )
    expect(savedMailSummary({ enabled: false, accounts: [] })).toBe('')
  })
})

describe('saved results', () => {
  const caches: NativeMailCache[] = []
  afterEach(() => caches.splice(0).forEach((cache) => cache.client.clear()))
  const newCache = (write = vi.fn(async () => {})) => {
    const cache = new NativeMailCache({
      read: async () => undefined,
      write,
      remove: async () => {},
    })
    caches.push(cache)
    return cache
  }

  it('come from both accounts, newest first, a page at a time', async () => {
    const mail = (id: string, day: number): NativeMessage => ({
      id,
      threadId: id,
      hasAttachment: false,
      receivedAt: new Date(Date.UTC(2026, 0, day)).toISOString(),
    })
    const asked: unknown[] = []
    const invoke = (async (command: string, args: Record<string, unknown>) => {
      asked.push([command, args.accountId, args.position, args.limit])
      const emails = args.accountId === 'a' ? [mail('1', 9), mail('2', 3)] : [mail('1', 5)]
      return { position: 0, total: emails.length, emails }
    }) as never
    const services = createNativeMailServices(invoke)
    const { saved } = combineMailAccounts(
      { ...services, projects: {} as never, cleanup: invoke },
      [
        { id: 'a', name: 'a@example.com', isReadOnly: false },
        { id: 'b', name: 'b@example.com', isReadOnly: false },
      ],
      newCache(),
    )
    const page = await saved!.search('gmail:all', { all: [] }, 1, 2)
    expect(page.emails.map(({ id }) => id)).toEqual([withAccount('b', '1'), withAccount('a', '2')])
    expect(page.total).toBe(3)
    expect(asked).toEqual([
      ['gmail_saved_search', 'a', 0, 3],
      ['gmail_saved_search', 'b', 0, 3],
    ])
    await saved!.text('gmail:all', withAccount('b', '1'))
    expect(asked.at(-1)).toEqual(['gmail_saved_text', 'b', undefined, undefined])
  })

  it('are not saved a second time', async () => {
    const write = vi.fn(async (_: string, __: unknown) => {})
    const cache = newCache(write as never)
    const list = { position: 0, total: 0, emails: [] }
    const key = (search: string) => nativeMailKeys.list('gmail', 'a', 'all', 0, 60, search)
    cache.client.setQueryData(key(savedSearchPrefix + 'lease'), list)
    cache.client.setQueryData(key('lease'), list)
    await cache.flush()
    const { state } = write.mock.calls[0][1] as { state: { queries: { queryKey: unknown[] }[] } }
    expect(state.queries.map(({ queryKey }) => queryKey[7])).toEqual(['lease'])
  })
})
