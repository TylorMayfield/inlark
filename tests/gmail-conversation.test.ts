import { describe, expect, it, vi } from 'vitest'
import {
  conversationTimeline,
  visibleConversation,
} from '../apps/desktop/src/renderer/src/gmail-conversation'
import { nativeGmail, type NativeMessage } from '../apps/desktop/src/renderer/src/jmap-native'

const row = (id: string, receivedAt: string, sent = false): NativeMessage => ({
  id,
  threadId: 'gmail-thread:18446744073709551614',
  receivedAt,
  sent,
  hasAttachment: false,
})

describe('Gmail conversation reader', () => {
  it('orders real received timestamps across offsets without repeating the active message', () => {
    const old = row('old', '2026-12-01T08:50:00-05:00')
    const anchor = row('active', '2026-12-01T14:10:00Z')
    const sent = row('sent', '2026-12-01T09:30:00-05:00', true)
    expect(conversationTimeline([sent, anchor, old, old], anchor)).toEqual({
      before: [old],
      after: [sent],
      anchorSent: false,
    })
    expect(conversationTimeline([sent], anchor).after).toEqual([sent])
    expect(conversationTimeline([sent], sent).anchorSent).toBe(true)
  })

  it('shows short conversations in full with no paging', () => {
    const old = row('old', '2026-12-01T08:00:00Z')
    const anchor = row('selected', '2026-12-01T09:00:00Z')
    const sent = row('sent', '2026-12-01T10:00:00Z', true)
    expect(visibleConversation(conversationTimeline([old, anchor, sent], anchor))).toEqual({
      before: [old],
      after: [sent],
      hiddenBefore: 0,
      hiddenAfter: 0,
    })
  })

  it('keeps the active message between bounded batches, then extends each side without duplicates', () => {
    const rows = Array.from({ length: 20 }, (_, n) =>
      row(String(n), new Date(n * 60_000).toISOString()),
    )
    const timeline = conversationTimeline(rows, rows[10]!)
    expect(visibleConversation(timeline)).toEqual({
      before: rows.slice(8, 10),
      after: rows.slice(11, 14),
      hiddenBefore: 8,
      hiddenAfter: 6,
    })
    expect(visibleConversation(timeline, { before: 5, after: 5 })).toEqual({
      before: rows.slice(3, 10),
      after: rows.slice(11, 19),
      hiddenBefore: 3,
      hiddenAfter: 1,
    })
    expect(visibleConversation(timeline, { before: 50, after: 50 })).toEqual({
      before: rows.slice(0, 10),
      after: rows.slice(11),
      hiddenBefore: 0,
      hiddenAfter: 0,
    })
    expect(visibleConversation(conversationTimeline(rows, rows.at(-1))).before).toEqual(
      rows.slice(14, 19),
    )
    expect(visibleConversation(conversationTimeline(rows, rows[0])).after).toEqual(rows.slice(1, 6))
  })

  it('requests history using the selected account and message, not an editable thread id', async () => {
    const invoke = vi.fn(
      async <T>(_command: string, _args?: Record<string, unknown>) => undefined as T,
    )
    await nativeGmail(invoke).conversation('account', 'selected')
    expect(invoke).toHaveBeenCalledExactlyOnceWith('gmail_conversation_get', {
      accountId: 'account',
      emailId: 'selected',
    })
  })
})
