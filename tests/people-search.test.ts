import { describe, expect, it } from 'vitest'
import { buildGmailSearch, emptyGmailFilters } from '../apps/desktop/src/renderer/src/gmail-search'
import type { NativeMessage } from '../apps/desktop/src/renderer/src/native-mail/contracts'
import {
  importantInbox,
  type ImportanceContext,
} from '../apps/desktop/src/renderer/src/native-mail/inbox/importance'
import {
  fromPerson,
  matchExcerpt,
  matchingPeople,
  peopleSearchQuery,
  searchGroups,
  searchWords,
  splitMatches,
} from '../apps/desktop/src/renderer/src/native-mail/search/people-search'
import { unreadGroups } from '../apps/desktop/src/renderer/src/smart-inbox'

const message = (id: string, email: string, more: Partial<NativeMessage> = {}): NativeMessage => ({
  id,
  threadId: 'thread-' + id,
  from: [{ email }],
  hasAttachment: false,
  ...more,
})
const context = (more: Partial<ImportanceContext> = {}): ImportanceContext => ({
  rules: new Map(),
  addresses: new Set(),
  threads: new Map(),
  now: Date.parse('2026-12-28T12:00:00Z'),
  ...more,
})

describe('searching for people', () => {
  it('keeps people and leaves out newsletters, services and shop addresses', () => {
    const real = (item: NativeMessage, more = {}) =>
      fromPerson(item, context(more), 'me@example.test')
    expect(real(message('a', 'priya@example.test'))).toBe(true)
    expect(real(message('b', 'news@example.test', { smartCategory: 'newsletters' }))).toBe(false)
    expect(real(message('c', 'x@example.test', { smartCategory: 'notifications' }))).toBe(false)
    expect(real(message('d', 'orders@shop.test'))).toBe(false)
    expect(real(message('e', 'newsome@example.test'))).toBe(true)
    expect(real(message('f', 'Me@example.test'))).toBe(true)
  })

  it('trusts who the user writes to and their own choices over the guess', () => {
    const order = message('d', 'orders@shop.test')
    expect(fromPerson(order, context({ addresses: new Set(['orders@shop.test']) }))).toBe(true)
    expect(fromPerson(order, context({ threads: new Map([['thread-d', null]]) }))).toBe(true)
    const rules = new Map([['priya@example.test', { category: 'newsletters' as const }]])
    expect(fromPerson(message('a', 'priya@example.test'), context({ rules }))).toBe(false)
  })

  it('narrows the Gmail search only while it fits', () => {
    expect(peopleSearchQuery('contract OR lease')).toMatch(/^\(contract OR lease\) -category:/)
    const long = 'x'.repeat(390)
    expect(peopleSearchQuery(long)).toBe(long)
  })

  it('searches mail to and from one person', () => {
    const person = { name: 'Priya', email: 'priya@example.test' }
    expect(buildGmailSearch('fee', { ...emptyGmailFilters, person })).toBe(
      '(fee) (from:priya@example.test OR to:priya@example.test OR cc:priya@example.test)',
    )
    expect(() =>
      buildGmailSearch('', { ...emptyGmailFilters, person: { name: '', email: 'a@b OR (x' } }),
    ).toThrow()
  })

  it('offers people by the start of any part of their name or address', () => {
    const people = [
      { name: 'Lena Fischer', email: 'lena@fischer.test' },
      { name: 'Helen Morgan', email: 'helen.morgan@example.test' },
    ]
    const names = (text: string) => matchingPeople(people, text).map(({ name }) => name)
    expect(names('len')).toEqual(['Lena Fischer'])
    expect(names('mor hel')).toEqual(['Helen Morgan'])
    expect(names('helen.morgan@')).toEqual(['Helen Morgan'])
    expect(names('')).toHaveLength(2)
  })

  it('marks the searched words and shows the text around them', () => {
    expect(searchWords('from:sam "door code" -spam wifi OR cabin')).toEqual([
      'door code',
      'wifi',
      'cabin',
    ])
    expect(splitMatches('A contract, subcontract', ['contract'])).toEqual([
      'A ',
      'contract',
      ', subcontract',
    ])
    expect(splitMatches('Costs (a+b)', ['(a+b)'])[1]).toBe('(a+b)')
    const text = 'Booked. The total was 612, so 102 each.\nThe wifi password is in the folder.'
    expect(matchExcerpt(text, ['wifi'])).toMatch(/^….{5,40}wifi password is in the folder\.$/)
    expect(matchExcerpt(text, ['boiler'])).toBe('')
  })

  it('groups results by age', () => {
    const at = (id: string, receivedAt: string) => message(id, 'a@example.test', { receivedAt })
    const groups = searchGroups(
      [
        at('a', '2026-12-28T10:00:00'),
        at('b', '2026-12-24T10:00:00'),
        at('c', '2026-05-01T10:00:00'),
        at('d', '2025-11-01T10:00:00'),
      ],
      new Date('2026-12-28T12:00:00'),
    )
    expect(groups.map(([name]) => name)).toEqual([
      'Today',
      'Past week',
      'Earlier this year',
      '2025',
    ])
  })
})

describe('mail read while its list is open', () => {
  const unread = message('new', 'a@example.test', { keywords: {}, receivedAt: '2026-12-27' })
  const read = message('old', 'b@example.test', {
    keywords: { $seen: true },
    receivedAt: '2026-12-28',
  })
  const opened = { ...unread, keywords: { $seen: true } }

  it('keeps its place in Important first', () => {
    const known = context({ addresses: new Set(['a@example.test', 'b@example.test']) })
    const order = (held?: Set<string>) =>
      importantInbox([read, opened], known, held).important.map(({ message }) => message.id)
    expect(order()).toEqual(['old', 'new'])
    expect(order(new Set(['new']))).toEqual(['new', 'old'])
  })

  it('keeps its group in Unread', () => {
    const groups = (held?: Set<string>) =>
      unreadGroups([opened], new Map(), held).map(([group]) => group)
    expect(groups()).toEqual(['seen'])
    expect(groups(new Set(['new']))).toEqual(['people'])
  })
})
