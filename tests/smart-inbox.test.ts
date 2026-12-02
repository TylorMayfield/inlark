import { describe, expect, it } from 'vitest'
import type { NativeMessage } from '../apps/desktop/src/renderer/src/jmap-native'
import { smartGroups, type SenderRule } from '../apps/desktop/src/renderer/src/smart-inbox'

const mail = (id: string, props: Partial<NativeMessage> = {}): NativeMessage => ({
  id,
  threadId: id,
  keywords: {},
  hasAttachment: false,
  ...props,
})

const sorted = (
  messages: NativeMessage[],
  mode: 'focused' | 'unread',
  overrides?: ReadonlyMap<string, SenderRule>,
) =>
  smartGroups(messages, mode, overrides).map(([name, messages]) => [
    name,
    messages.map((m) => m.id),
  ])

describe('Gmail smart inbox', () => {
  it('keeps priority and starred distinct and never duplicates messages', () => {
    const messages = [
      mail('read-star', { keywords: { $seen: true, $flagged: true } }),
      mail('promo', { smartCategory: 'newsletters' }),
      mail('both', {
        isImportant: true,
        smartCategory: 'notifications',
        keywords: { $seen: true, $flagged: true },
      }),
      mail('friend'),
      mail('alert', { smartCategory: 'notifications' }),
      mail('other-friend'),
    ]
    expect(sorted(messages, 'focused')).toEqual([
      ['priority', ['both']],
      ['starred', ['read-star']],
      ['people', ['friend', 'other-friend']],
      ['notifications', ['alert']],
      ['newsletters', ['promo']],
    ])
  })

  it('moves only known read ordinary messages into Seen in the Unread view', () => {
    const messages = [
      mail('first', { smartCategory: 'newsletters', keywords: { $seen: true } }),
      mail('second', { smartCategory: 'notifications', keywords: { $seen: false } }),
      mail('third', { keywords: undefined }),
    ]
    expect(sorted(messages, 'unread')).toEqual([
      ['people', ['third']],
      ['notifications', ['second']],
      ['seen', ['first']],
    ])
    expect(sorted(messages, 'focused')).toEqual([
      ['people', ['third']],
      ['notifications', ['second']],
      ['newsletters', ['first']],
    ])
  })

  it('uses per-sender corrections case insensitively, without affecting other senders', () => {
    const messages = [
      mail('first', { from: [{ email: ' Alerts@Example.Test ' }], isImportant: true }),
      mail('second', { from: [{ email: 'alerts@example.test' }] }),
      mail('third', { from: [{ email: 'other@example.test' }], smartCategory: 'notifications' }),
    ]
    const rules = new Map<string, SenderRule>([
      ['alerts@example.test', { priority: false, category: 'newsletters' }],
    ])
    expect(sorted(messages, 'focused', rules)).toEqual([
      ['notifications', ['third']],
      ['newsletters', ['first', 'second']],
    ])
    expect(
      sorted(messages, 'focused', new Map([['other@example.test', { priority: true }]])),
    ).toEqual([
      ['priority', ['first', 'third']],
      ['people', ['second']],
    ])
  })
})
