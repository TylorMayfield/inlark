import { describe, expect, it } from 'vitest'
import {
  encodeAttachment,
  responseDraft,
  safeAttachmentName,
  savedReply,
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

  it('replies to all visible participants, deduplicates, excludes identities, and preserves Cc', () => {
    const { draft } = responseDraft(
      'replyAll',
      {
        ...message,
        to: [{ email: 'ME@example.test' }, { email: 'friend@example.test' }],
        cc: [
          { email: 'FRIEND@example.test' },
          { email: 'copy@example.test' },
          { email: 'alias@example.test' },
          { email: 'bad address' },
        ],
      },
      'Original body',
      'December 7',
      ['me@example.test', 'alias@example.test'],
    )
    expect(draft.recipient).toBe('replies@example.test, friend@example.test')
    expect(draft.cc).toBe('copy@example.test')
    expect(draft.bcc).toBe('')
    expect(draft.subject).toBe('Re: Road trip')
    expect(draft.replySourceId).toBe('native-id')
    expect(draft.threading?.inReplyTo).toBe('<trip@example.test>')
    expect(draft.body).toContain('wrote:')
  })

  it('uses From without Reply-To and promotes Cc when all To addresses belong to the user', () => {
    const { draft } = responseDraft(
      'replyAll',
      {
        ...message,
        replyTo: [],
        from: [{ email: 'me@example.test' }],
        to: [{ email: 'me@example.test' }],
        cc: [{ email: 'other@example.test' }],
      },
      '',
      '',
      ['me@example.test'],
    )
    expect(draft.recipient).toBe('other@example.test')
    expect(draft.cc).toBe('')
    expect(responseDraft('replyAll', { ...message, replyTo: [] }, '', '').draft.recipient).toBe(
      'maya@example.test',
    )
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

describe('A reply already saved for an email', () => {
  const reply = responseDraft('reply', message, 'Hello', 'December 2')
  const other = responseDraft(
    'reply',
    { ...message, id: 'other-id', messageId: '<other@example.test>' },
    'Something else',
    'December 1',
  )

  it('is never the reply to a different email', () => {
    expect(savedReply([{ id: '', draft: other.draft }], reply)).toBeUndefined()
    const { threading: _, ...unthreaded } = other.draft
    expect(savedReply([{ id: '', draft: unthreaded }], reply)).toBeUndefined()
  })

  it('is found among others, also after the email moved to another folder', () => {
    const moved = { ...reply.draft, body: 'Half written', replySourceId: 'id-before-the-move' }
    const saved = [
      { id: '1a', draft: other.draft },
      { id: '2b', draft: moved },
    ]
    expect(savedReply(saved, reply)).toEqual({
      id: '2b',
      draft: { ...moved, replySourceId: message.id },
    })
  })

  it('is not looked for when forwarding', () => {
    const forward = responseDraft('forward', message, 'Hello', 'December 2')
    expect(savedReply([{ id: '1a', draft: reply.draft }], forward)).toBeUndefined()
  })
})
