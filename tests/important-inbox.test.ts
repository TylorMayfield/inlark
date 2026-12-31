import { describe, expect, it } from 'vitest'
import type { Answer } from '../apps/desktop/src/renderer/src/native-mail/answers/answers'
import type { NativeMessage } from '../apps/desktop/src/renderer/src/native-mail/contracts'
import {
  importantInbox,
  placeMessage,
  visibleMessages,
  type ImportanceContext,
} from '../apps/desktop/src/renderer/src/native-mail/inbox/importance'

const now = Date.parse('2026-12-27T12:00:00Z')
const ago = (hours: number) => new Date(now - hours * 3_600_000).toISOString()
const mail = (id: string, email: string, props: Partial<NativeMessage> = {}): NativeMessage => ({
  id,
  threadId: id,
  from: [{ email }],
  receivedAt: ago(2),
  keywords: {},
  hasAttachment: false,
  smartCategory: 'people',
  ...props,
})
const context = (props: Partial<ImportanceContext> = {}): ImportanceContext => ({
  rules: new Map(),
  addresses: new Set(['maya@example.test']),
  threads: new Map([['thread', ago(5)]]),
  now,
  ...props,
})
const ids = (messages: NativeMessage[]) => messages.map(({ id }) => id)
const why = (message: NativeMessage, props?: Partial<ImportanceContext>) => {
  const place = placeMessage(message, context(props))
  return 'reason' in place ? place.reason : place.category
}

describe('what counts as important', () => {
  it('puts replies, known people and starred mail first', () => {
    expect(why(mail('a', 'new@example.test', { threadId: 'thread' }))).toBe('Replied to you')
    expect(why(mail('a', 'new@example.test', { threadId: 'thread', receivedAt: ago(9) }))).toBe(
      'You replied',
    )
    expect(why(mail('a', 'Maya@Example.test'))).toBe('You’ve emailed before')
    expect(why(mail('a', 'new@example.test', { keywords: { $flagged: true } }))).toBe('Starred')
    expect(why(mail('a', 'new@example.test'))).toBe('people')
  })

  it.each([
    ['Your payment failed', 'Needs action'],
    ['Payment of $42.10 was declined', 'Needs action'],
    ['Your domain example.test expires in 3 days', 'Needs action'],
    ['Action required: confirm your billing address', 'Needs action'],
    ['Your verification code is 123456', 'Sign-in code'],
    ['Payment received', 'notifications'],
    ['Your backup is complete', 'notifications'],
    ['[acme/shop] Fix payment failed page', 'notifications'],
  ])('sorts the automated subject “%s” as %s', (subject, expected) => {
    expect(
      why(
        mail('a', 'noreply@service.test', {
          subject,
          smartCategory: 'notifications',
          receivedAt: ago(0.5),
        }),
      ),
    ).toBe(expected)
  })

  it('lets sign-in codes and old requests fall back into their group', () => {
    const automated = { smartCategory: 'notifications' as const }
    const code = { ...automated, subject: 'Your security code' }
    expect(why(mail('a', 'noreply@service.test', { ...code, receivedAt: ago(2) }))).toBe(
      'notifications',
    )
    const failed = { ...automated, subject: 'Your payment failed' }
    expect(why(mail('a', 'noreply@service.test', { ...failed, receivedAt: ago(24 * 20) }))).toBe(
      'notifications',
    )
  })

  it('ignores marketing wording and Gmail’s mark on newsletters', () => {
    const newsletter = { smartCategory: 'newsletters' as const }
    expect(
      why(mail('a', 'deals@shop.test', { ...newsletter, subject: 'Action required: 50% off' })),
    ).toBe('newsletters')
    expect(why(mail('a', 'news@shop.test', { ...newsletter, isImportant: true }))).toBe(
      'newsletters',
    )
    expect(why(mail('a', 'new@example.test', { isImportant: true }))).toBe('Important in Gmail')
  })

  it('always follows the choice made for a sender', () => {
    const starred = mail('a', 'maya@example.test', { keywords: { $flagged: true } })
    expect(why(starred, { rules: new Map([['maya@example.test', { priority: false }]]) })).toBe(
      'people',
    )
    const news = mail('a', 'news@shop.test', { smartCategory: 'newsletters' })
    expect(why(news, { rules: new Map([['news@shop.test', { priority: true }]]) })).toBe(
      'Always important',
    )
    expect(why(news, { rules: new Map([['news@shop.test', { category: 'notifications' }]]) })).toBe(
      'notifications',
    )
  })
})

describe('the important-first inbox', () => {
  const messages = [
    mail('read', 'maya@example.test', { keywords: { $seen: true }, receivedAt: ago(1) }),
    mail('unread', 'maya@example.test', { receivedAt: ago(3) }),
    mail('hello', 'new@example.test'),
    mail('pr1', 'notifications@github.com', {
      from: [{ name: 'Sam', email: 'notifications@github.com' }],
      smartCategory: 'newsletters',
    }),
    mail('pr2', 'noreply@mail.github.com', {
      from: [{ name: 'Kim', email: 'noreply@mail.github.com' }],
      smartCategory: 'notifications',
      receivedAt: ago(1),
    }),
    mail('weekly', 'hi@weekly.test', { smartCategory: 'newsletters' }),
  ]
  const inbox = importantInbox(messages, context())

  it('places every message once, with unread important mail first', () => {
    expect(inbox.important.map(({ message }) => message.id)).toEqual(['unread', 'read'])
    expect(inbox.other.map(({ id }) => id)).toEqual(['hello'])
    expect(inbox.newsletters.map(({ key }) => key)).toEqual(['hi@weekly.test'])
  })

  it('groups one service’s mail under its own name', () => {
    expect(inbox.updates).toMatchObject([
      { key: 'github.com', name: 'GitHub', unread: 2, messages: [{ id: 'pr2' }, { id: 'pr1' }] },
    ])
  })

  it('counts only rows on screen as visible, and leaves newsletters to their own page', () => {
    const ids = (open: string[]) => visibleMessages(inbox, new Set(open)).map(({ id }) => id)
    expect(ids([])).toEqual(['unread', 'read', 'hello'])
    expect(ids(['updates:github.com'])).toEqual(['unread', 'read', 'hello', 'pr2', 'pr1'])
  })
})

describe('answers in the inbox', () => {
  const service = { smartCategory: 'notifications' as const }
  const parcel = (status: 'ordered' | 'shipped' | 'out', order = '10442') =>
    ({ kind: 'parcel', status, order, tracking: `T${order}` }) as const
  const bill = (due: string) =>
    ({ kind: 'bill', amount: '$84.20', value: 84.2, due, state: 'due' }) as const

  it('raises a code its subject does not mention, and a bill until it is due', () => {
    const answers = new Map<string, Answer>([
      ['code', { kind: 'code', code: '482913' }],
      ['bill', bill('2027-01-05')],
      ['old', bill('2026-12-20')],
    ])
    expect(why(mail('code', 'a@bank.test', service), { answers })).toBe('Sign-in code')
    expect(why(mail('bill', 'a@power.test', service), { answers })).toBe('Bill due')
    expect(why(mail('old', 'a@power.test', service), { answers })).toBe('notifications')
  })

  it('gives a parcel one row, in Important on the day it comes and in Updates before', () => {
    const messages = [
      mail('out', 'track@carrier.test', { ...service, receivedAt: ago(1) }),
      mail('sent', 'orders@shop.test', { ...service, receivedAt: ago(30) }),
      mail('later', 'orders@shop.test', { ...service, receivedAt: ago(20) }),
      mail('news', 'orders@shop.test', { ...service, receivedAt: ago(3) }),
    ]
    const answers = new Map<string, Answer>([
      ['out', parcel('out')],
      ['sent', parcel('shipped')],
      ['later', parcel('shipped', '20001')],
    ])
    const inbox = importantInbox(messages, context({ answers }))
    expect(inbox.important.map(({ reason, parcel }) => [reason, ids(parcel!.messages)])).toEqual([
      ['Parcel', ['out', 'sent']],
    ])
    expect(inbox.updates.map(({ messages: group }) => ids(group))).toEqual([['news'], ['later']])
    // Folded emails stay out of reach of “select all” until the row is opened.
    expect(ids(visibleMessages(inbox, new Set()))).toEqual(['news', 'later'])
    const open = new Set([`updates:${inbox.important[0].parcel!.key}`])
    expect(ids(visibleMessages(inbox, open))).toEqual(['out', 'sent', 'news', 'later'])
  })

  it('leaves the user’s own choices about mail in charge', () => {
    const answers = new Map<string, Answer>([
      ['star', parcel('out')],
      ['never', parcel('out', '20001')],
    ])
    const inbox = importantInbox(
      [
        mail('star', 'orders@shop.test', { ...service, keywords: { $flagged: true } }),
        mail('never', 'orders@quiet.test', service),
      ],
      context({ answers, rules: new Map([['orders@quiet.test', { priority: false }]]) }),
    )
    expect(inbox.important.map(({ message, reason }) => [message.id, reason])).toEqual([
      ['star', 'Starred'],
    ])
    expect(inbox.updates.map(({ messages: group }) => ids(group))).toEqual([['never']])
  })
})
