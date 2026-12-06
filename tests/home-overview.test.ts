import { describe, expect, it } from 'vitest'
import {
  homeOverview,
  homeTime,
  type HomeMessage,
} from '../apps/desktop/src/renderer/src/home-overview'

const now = Date.UTC(2026, 11, 5, 18)
const message = (id: string, extra: Partial<HomeMessage> = {}): HomeMessage => ({
  id,
  threadId: id,
  subject: id,
  hasAttachment: false,
  receivedAt: new Date(now - 60_000).toISOString(),
  ...extra,
})

describe('Home overview', () => {
  it('puts explicit stars and importance ahead of unread mail, without treating all mail as important', () => {
    const result = homeOverview(
      [
        message('newsletter', { smartCategory: 'newsletters' }),
        message('read', { keywords: { $seen: true } }),
        message('unread', { smartCategory: 'people' }),
        message('important', { isImportant: true, keywords: { $seen: true } }),
        message('starred', { keywords: { $flagged: true, $seen: true } }),
      ],
      now,
    )
    expect(result.highlights.map(({ message, reason }) => [message.id, reason])).toEqual([
      ['starred', 'Starred by you'],
      ['important', 'Marked important'],
      ['unread', 'Unread · People'],
    ])
    expect(result.marked).toHaveLength(2)
    expect(result.unread).toHaveLength(2)
    expect(result.newsletters.map((m) => m.id)).toEqual(['newsletter'])
  })

  it('only suggests older unread mail with a valid past date', () => {
    const result = homeOverview(
      [
        message('invalid', { receivedAt: 'bad-date' }),
        message('future', { receivedAt: new Date(now + 10 * 86_400_000).toISOString() }),
        message('recent'),
        message('old', { receivedAt: new Date(now - 4 * 86_400_000).toISOString() }),
        message('older-read', {
          receivedAt: new Date(now - 9 * 86_400_000).toISOString(),
          keywords: { $seen: true },
        }),
      ],
      now,
    )
    expect(result.olderUnread?.id).toBe('old')
    expect(homeTime('bad-date', now)).toBe('')
  })

  it('deduplicates identities and excludes sent mail from counts and recommendations', () => {
    const incoming = message('same', { hasAttachment: true })
    const result = homeOverview(
      [incoming, incoming, message('sent', { sent: true, isImportant: true })],
      now,
    )
    expect(result.recent).toHaveLength(1)
    expect(result.attachments).toHaveLength(1)
    expect(result.marked).toHaveLength(0)
  })

  it('keeps the overview bounded and handles empty inboxes', () => {
    const result = homeOverview(
      Array.from({ length: 12 }, (_, i) => message(String(i))),
      now,
    )
    expect(result.highlights).toHaveLength(5)
    expect(homeOverview([], now).highlights).toEqual([])
    expect(homeOverview([], now).olderUnread).toBeUndefined()
  })
})
