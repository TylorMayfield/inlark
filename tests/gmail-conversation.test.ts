import { describe, expect, it, vi } from 'vitest'
import { conversationTimeline } from '../apps/desktop/src/renderer/src/gmail-conversation'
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
