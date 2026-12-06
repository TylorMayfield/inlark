import { describe, expect, it } from 'vitest'
import { defaultSettings, identityKey, type Identity, type Message } from '@inlark/core'
import { composeDraft } from '../apps/desktop/src/renderer/src/legacy-mail/compose-draft'

const identity: Identity = { id: 'me', accountId: 'account', name: 'Me', email: 'me@example.test' }
const message: Message = {
  id: 'message',
  accountId: 'account',
  threadId: 'thread',
  subject: 'A plan',
  from: [{ name: 'Friend <Admin>', email: 'friend@example.test' }],
  to: [{ email: identity.email }],
  cc: [],
  bcc: [],
  replyTo: [{ email: 'reply@example.test' }],
  receivedAt: '2026-12-05T12:00:00Z',
  preview: 'Hello',
  keywords: {},
  mailboxIds: { inbox: true },
  size: 30,
  hasAttachment: false,
  messageId: ['<original@example.test>'],
  references: ['<previous@example.test>'],
}
const base = {
  accountId: 'account',
  identities: [identity],
  settings: defaultSettings,
  draftId: 'draft',
  updatedAt: '2026-12-05T13:00:00Z',
}

describe('legacy draft construction', () => {
  it('keeps Reply-To, reply headers and encryption when replying to protected mail', () => {
    const draft = composeDraft({
      ...base,
      message: {
        ...message,
        security: { encrypted: true, state: 'decrypted', signature: 'valid', confirmed: true },
      },
      body: 'The original message.',
    })
    expect(draft.to).toEqual(message.replyTo)
    expect(draft.subject).toBe('Re: A plan')
    expect(draft.inReplyTo).toEqual(message.messageId)
    expect(draft.references).toEqual(['<previous@example.test>', '<original@example.test>'])
    expect(draft.replyThreadId).toBe('thread')
    expect(draft.encryption).toBe('encrypt')
    expect(draft.encryptionRequired).toBe(true)
  })

  it('escapes quoted sender/body text and keeps the editable signature in both alternatives', () => {
    const settings = {
      ...defaultSettings,
      signatures: { [identityKey('account', identity.id)]: 'Best,\nMe' },
    }
    const draft = composeDraft({
      ...base,
      settings,
      message,
      body: '<script>sample</script>\nSecond line',
      partial: { text: 'My response' },
    })
    expect(draft.html).toContain('Friend &lt;Admin&gt;')
    expect(draft.html).toContain('&lt;script&gt;sample&lt;/script&gt;')
    expect(draft.html).toContain('data-inlark-signature-text')
    expect(draft.html).toContain('<blockquote>')
    expect(draft.text).toContain('My response\n\nBest,\nMe')
    expect(draft.text).toContain('> <script>sample</script>\n> Second line')
  })

  it('starts forwards without reply threading and preserves explicit new-message fields', () => {
    const forward = composeDraft({ ...base, message, kind: 'forward', body: 'Original' })
    expect(forward.to).toEqual([])
    expect(forward.subject).toBe('Fwd: A plan')
    expect(forward.inReplyTo).toBeUndefined()
    expect(forward.replyThreadId).toBeUndefined()
    const fresh = composeDraft({
      ...base,
      partial: { to: [{ email: 'new@example.test' }], subject: 'New subject', text: 'Draft text' },
    })
    expect(fresh.to).toEqual([{ email: 'new@example.test' }])
    expect(fresh.subject).toBe('New subject')
    expect(fresh.text).toBe('Draft text')
  })
})
