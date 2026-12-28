import { describe, expect, it } from 'vitest'
import {
  catchUpOrder,
  catchUpView,
  openingText,
  passed,
  senderHistory,
  sendersToCheck,
  type SenderHistory,
} from '../apps/desktop/src/renderer/src/native-mail/catch-up/catch-up'
import type { NativeMessage } from '../apps/desktop/src/renderer/src/native-mail/contracts'
import type { SenderBundle } from '../apps/desktop/src/renderer/src/native-mail/inbox/importance'

const issue = (
  id: string,
  sender: string,
  hoursAgo: number,
  keywords: Record<string, boolean> = {},
): NativeMessage => ({
  id,
  threadId: id,
  subject: id,
  from: [{ email: sender }],
  receivedAt: new Date(Date.UTC(2026, 11, 20) - hoursAgo * 3_600_000).toISOString(),
  keywords,
  hasAttachment: false,
})
const bundle = (key: string, ...messages: NativeMessage[]): SenderBundle => ({
  key,
  name: key.split('@')[0],
  messages,
  unread: messages.filter((message) => !message.keywords?.$seen).length,
})
const many = (count: number, keywords?: Record<string, boolean>) =>
  Array.from({ length: count }, (_, index) =>
    issue(`h${index}`, 'deals@shop.test', index, keywords),
  )

const beans = issue('beans', 'hi@kitchen.test', 1)
const margins = issue('margins', 'hi@type.test', 3)
const deal1 = issue('deal1', 'deals@shop.test', 2)
const deal2 = issue('deal2', 'deals@shop.test', 5)
const old = issue('old', 'hi@old.test', 4, { $seen: true })
const newsletters = [
  bundle('hi@kitchen.test', beans),
  bundle('deals@shop.test', deal1, deal2),
  bundle('hi@type.test', margins),
  bundle('hi@old.test', old),
]
const mail = (...changed: NativeMessage[]) =>
  new Map(
    [beans, margins, deal1, deal2, old, ...changed].map(
      (message) => [message.id, message] as const,
    ),
  )
const never = new Map<string, SenderHistory>([
  ['hi@kitchen.test', null],
  ['hi@type.test', null],
  ['deals@shop.test', { total: 26 }],
])
const senders = sendersToCheck(newsletters)
const ids = (messages: NativeMessage[]) => messages.map(({ id }) => id)

describe('senders the user never opens', () => {
  it('looks up only senders with nothing opened in the inbox, the busiest first', () => {
    expect(senders).toEqual(['deals@shop.test', 'hi@kitchen.test', 'hi@type.test'])
  })
  it('never puts an address that could change the search into one', () => {
    const odd = 'a) OR (b@shop.test'
    expect(sendersToCheck([bundle(odd, issue('a', odd, 1))])).toEqual([])
  })
  it('needs enough mail, all of it unopened and none of it kept', () => {
    expect(senderHistory('deals@shop.test', many(5))).toEqual({ total: 5 })
    expect(senderHistory('deals@shop.test', many(4))).toBeNull()
    expect(
      senderHistory('deals@shop.test', [
        ...many(9),
        issue('x', 'deals@shop.test', 1, { $seen: true }),
      ]),
    ).toBeNull()
    expect(senderHistory('deals@shop.test', many(9, { $flagged: true }))).toBeNull()
  })
  it('ignores mail the search found from someone else', () => {
    expect(
      senderHistory('deals@shop.test', [...many(4), issue('x', 'more.deals@shop.test', 1)]),
    ).toBeNull()
  })
})

describe('the catch-up page', () => {
  const order = catchUpOrder(newsletters, senders, never)

  it('reads new issues newest first, apart from what was read and what is never opened', () => {
    const view = catchUpView(order, mail(), never, new Set())
    expect(ids(view.issues)).toEqual(['beans', 'margins'])
    expect(ids(view.read)).toEqual(['old'])
    expect(view.unopened).toMatchObject([
      { name: 'deals', total: 26, messages: [{ id: 'deal1' }, { id: 'deal2' }] },
    ])
  })
  it('starts senders still being checked below the ones that will stay', () => {
    const checked = new Map<string, SenderHistory>([['hi@type.test', null]])
    expect(catchUpOrder(newsletters, senders, checked).unread).toEqual([
      'margins',
      'beans',
      'deal1',
      'deal2',
    ])
  })
  it('leaves a sender where it is once the reader has reached it', () => {
    const view = catchUpView(order, mail(), never, new Set(['deal1']))
    expect(ids(view.issues)).toEqual(['beans', 'deal1', 'margins', 'deal2'])
    expect(view.unopened).toEqual([])
  })
  it('keeps a kept issue on the page and out of what gets archived', () => {
    const kept = { ...beans, keywords: { $flagged: true } }
    const view = catchUpView(order, mail(kept), never, new Set(['beans', 'margins']))
    expect(ids(view.issues)).toEqual(['beans', 'margins'])
    expect(view.kept).toBe(1)
    expect(ids(view.soFar)).toEqual(['margins'])
    expect(ids(view.all)).toEqual(['deal1', 'margins', 'deal2', 'old'])
  })
  it('archives only what was passed until the end', () => {
    const view = catchUpView(order, mail(), never, new Set(['beans']))
    expect(ids(view.soFar)).toEqual(['beans'])
  })
  it('never includes mail that arrived after the page opened', () => {
    const late = issue('late', 'hi@kitchen.test', 0)
    expect(ids(catchUpView(order, mail(late), never, new Set()).all)).not.toContain('late')
  })
  it('drops mail that has left the inbox', () => {
    const without = mail()
    without.delete('beans')
    expect(ids(catchUpView(order, without, never, new Set()).issues)).toEqual(['margins'])
  })
  it('counts everything down to the reader as passed', () => {
    expect(passed([beans, margins], 'beans')).toEqual(['beans'])
    expect(passed([beans, margins], null)).toEqual(['beans', 'margins'])
  })
})

describe('how an issue starts', () => {
  it('skips the links, notices and masthead above the first line', () => {
    expect(
      openingText(
        'View this email in your browser\nThe Slow Kitchen\nIssue 41\n[image: logo]\n' +
          'https://example.test/a?b=c\n\nBeans\n\nSalt them early, and stop checking.\nThat is all.',
        'Beans',
      ),
    ).toBe('Salt them early, and stop checking. That is all.')
  })
  it('keeps sentences that only begin like a notice', () => {
    const text = 'View the garden from the back door before you plan a single bed.'
    expect(openingText(text)).toBe(text)
  })
  it('removes invisible padding and link addresses', () => {
    expect(openingText('\u200c\u00ad\u034fRead the story (https://example.test/x) today.')).toBe(
      'Read the story today.',
    )
  })
  it('ends long text on a whole word', () => {
    const text = openingText('word '.repeat(200) + '.')
    expect(text.endsWith('word…')).toBe(true)
    expect(text.length).toBeLessThanOrEqual(341)
  })
  it('has nothing to show for an issue made of pictures', () => {
    expect(openingText('[image: a]\nhttps://example.test/1\n---')).toBe('')
  })
})
