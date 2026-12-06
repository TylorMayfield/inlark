import { describe, expect, it } from 'vitest'
import {
  quoteBlock,
  quotedBodySuffix,
  splitQuotedBody,
} from '../apps/desktop/src/renderer/src/compose-quote-format'
import { responseDraft } from '../apps/desktop/src/renderer/src/mail-actions'
import type { NativeBody } from '../apps/desktop/src/renderer/src/jmap-native'

const message: NativeBody = {
  id: 'message',
  threadId: 'thread',
  subject: 'The design',
  from: [{ name: 'Maya', email: 'maya@example.test' }],
  hasAttachment: false,
  messageId: '<original@example.test>',
  htmlBody: '<table style="background:#fff"><tr><td><b>The design</b></td></tr></table>',
}

describe('quoted messages', () => {
  it('separates a native reply from its history without changing the wire body', () => {
    const seed = responseDraft(
      'reply',
      message,
      'Original\n\nMore detail\n> Nested quote',
      'December 5',
    )
    const body = 'My response\n\nwith a second paragraph' + seed.draft.body
    const split = splitQuotedBody(body)
    expect(split.message).toBe('My response\n\nwith a second paragraph')
    expect(split.quote).toEqual({
      mode: 'reply',
      header: 'On December 5, Maya wrote:',
      text: 'Original\n\nMore detail\n> Nested quote',
    })
    expect(split.message + quotedBodySuffix(body)).toBe(body)
    expect(seed.quoteHtml).toBe(message.htmlBody)
    expect(seed.draft.threading?.inReplyTo).toBe(message.messageId)
    expect(seed.draft.replySourceId).toBe(message.id)
    expect(seed.source).toBe(message)
  })

  it('preserves a forward’s headers and plain-text alternative on save and edit', () => {
    const { draft } = responseDraft('forward', message, 'Original\n\nBody', 'December 5')
    const split = splitQuotedBody(draft.body)
    expect(split.message).toBe('')
    expect(split.quote?.mode).toBe('forward')
    expect(split.quote?.header).toContain('Subject: The design')
    expect(split.quote?.text).toBe('Original\n\nBody')
    const edited = 'An introduction' + quotedBodySuffix(draft.body)
    expect(splitQuotedBody(edited).message).toBe('An introduction')
    expect(splitQuotedBody(edited).quote).toEqual(split.quote)
  })

  it.each([
    'A normal message\n\nwith paragraphs',
    'On Saturday I wrote:\nsomething',
    'Notes\n\nOn Saturday I wrote:\nNot quoted',
    '---------- Forwarded message ----------',
  ])('leaves authored text alone: %s', (text) => {
    expect(splitQuotedBody(text)).toEqual({ message: text })
    expect(quotedBodySuffix(text)).toBe('')
  })

  it('escapes quote metadata while keeping the sanitized graphical body intact', () => {
    const html = quoteBlock({
      mode: 'reply',
      header: 'Maya <maya@example.test> wrote:',
      text: '<not markup> "quoted"',
      html: message.htmlBody!,
    })
    expect(html).toContain('data-inlark-quote="reply"')
    expect(html).toContain('data-quote-text="&lt;not markup&gt; &quot;quoted&quot;"')
    expect(html).toContain('Maya &lt;maya@example.test&gt; wrote:')
    expect(html).toContain(message.htmlBody)
  })
})
