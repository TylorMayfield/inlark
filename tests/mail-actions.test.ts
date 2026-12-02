import { describe, expect, it } from 'vitest'
import {
  encodeAttachment,
  responseDraft,
  safeAttachmentName,
} from '../apps/desktop/src/renderer/src/mail-actions'
import type { NativeBody } from '../apps/desktop/src/renderer/src/jmap-native'

const message: NativeBody = {
  id: 'native-id',
  threadId: 'thread',
  from: [{ name: 'Maya', email: 'maya@example.test' }],
  replyTo: [{ email: 'replies@example.test' }],
  subject: 'Re: Road trip',
  messageId: '<trip@example.test>',
  references: ['<prior@example.test>', '<prior@example.test>', 'not a message ID'],
  hasAttachment: true,
}

describe('Gmail compose actions', () => {
  it('uses Reply-To, avoids duplicate subject prefixes, and carries only valid reply IDs', () => {
    const { draft } = responseDraft('reply', message, 'Line 1\nLine 2', 'December 2')
    expect(draft.recipient).toBe('replies@example.test')
    expect(draft.subject).toBe('Re: Road trip')
    expect(draft.body).toBe('\n\nOn December 2, Maya wrote:\n> Line 1\n> Line 2')
    expect(draft.threading).toEqual({
      inReplyTo: '<trip@example.test>',
      references: ['<prior@example.test>', '<trip@example.test>'],
    })
  })

  it('does not add recipients, attachments, or reply headers when forwarding', () => {
    const { draft } = responseDraft('forward', message, 'Original body', '')
    expect(draft.subject).toBe('Fwd: Re: Road trip')
    expect(draft.recipient).toBe('')
    expect(draft.threading).toBeUndefined()
    expect(draft.body).toContain('From: Maya <maya@example.test>')
    expect(draft.body).toContain('Original body')
  })

  it('sanitizes unsafe filenames without changing ordinary names, and encodes file bytes exactly', async () => {
    expect(safeAttachmentName('../invoice.pdf')).toBe('_invoice.pdf')
    expect(safeAttachmentName('CON.txt')).toBe('attachment')
    expect(safeAttachmentName('a\u202eb.pdf')).toBe('a_b.pdf')
    expect(
      await encodeAttachment(
        new File([Uint8Array.of(0, 255, 42)], 'report.txt', { type: 'text/plain' }),
      ),
    ).toEqual({
      filename: 'report.txt',
      contentType: 'text/plain',
      base64: 'AP8q',
    })
  })
})
