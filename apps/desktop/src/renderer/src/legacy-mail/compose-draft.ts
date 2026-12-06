import {
  identitySignature,
  replyRecipients,
  type Address,
  type Draft,
  type Identity,
  type Message,
  type Settings,
} from '@inlark/core'
import { longDate } from '../mail-date'
import { signatureBlock, signatureText, textSignatureMarker } from '../signature-format'
import { sanitizeQuotedHtml } from '../quoted-message-html'
import { emailBodyHtml } from '../email-html'
import { quoteBlock } from '../compose-quote-format'

export type ComposeKind = 'reply' | 'replyAll' | 'forward'
const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  )

/** Construct both alternatives together, preserving signatures, addressing and reply protection. */
export function composeDraft({
  accountId: id,
  message,
  identities,
  settings,
  kind = 'reply',
  partial = {},
  body = '',
  draftId,
  updatedAt,
}: {
  accountId: string
  message?: Message
  identities: Identity[]
  settings: Settings
  kind?: ComposeKind
  partial?: Partial<Draft>
  body?: string
  draftId?: string
  updatedAt?: string
}): Draft {
  if (!identities.length) throw new Error('This account has no permitted sending identities.')
  const recipients = message ? replyRecipients(message, identities, kind === 'replyAll') : undefined
  const identity = recipients?.identity || identities[0]
  const signature = identitySignature(settings, identity)
  const who = (list: Address[]) =>
    list.map((a) => (a.name ? a.name + ' <' + a.email + '>' : a.email)).join(', ')
  const header = !message
    ? []
    : kind === 'forward'
      ? [
          '---------- Forwarded message ----------',
          'From: ' + who(message.from),
          'Date: ' + longDate(message.receivedAt),
          'Subject: ' + (message.subject || '(No subject)'),
          'To: ' + who(message.to),
          ...(message.cc.length ? ['Cc: ' + who(message.cc)] : []),
        ]
      : ['On ' + longDate(message.receivedAt) + ', ' + who(message.from) + ' wrote:']
  const quote = message
    ? quoteBlock({
        mode: kind === 'forward' ? 'forward' : 'reply',
        header: header.join('\n'),
        text: body,
        html: message.html
          ? sanitizeQuotedHtml(emailBodyHtml(message))
          : '<p>' + escapeHtml(body).replace(/\n/g, '<br/>') + '</p>',
      })
    : ''
  const html =
    '<p>' +
    escapeHtml(partial.text || '').replace(/\n/g, '<br/>') +
    '</p>' +
    (signature.format === 'html'
      ? signature.value.trim()
        ? signatureBlock(signature.value)
        : ''
      : signature.value
        ? '<p ' +
          textSignatureMarker +
          '=""><br/>' +
          escapeHtml(signature.value).replace(/\n/g, '<br/>') +
          '</p>'
        : '') +
    quote
  const text = [
    partial.text || '',
    signature.format === 'html' ? signatureText(signature.value) : signature.value,
    message
      ? header.join('\n') + '\n' + (kind === 'forward' ? body : body.replace(/^/gm, '> '))
      : '',
  ]
    .filter(Boolean)
    .join('\n\n')
  const draft: Draft = {
    id: draftId ?? crypto.randomUUID(),
    accountId: id,
    identityId: identity.id,
    to: kind === 'forward' ? [] : recipients?.to || [],
    cc: recipients?.cc || [],
    bcc: [],
    subject: message
      ? (kind === 'forward' ? 'Fwd: ' : /^re:/i.test(message.subject) ? '' : 'Re: ') +
        message.subject
      : '',
    attachments: [],
    updatedAt: updatedAt ?? new Date().toISOString(),
    status: 'local',
    ...(message?.security?.encrypted
      ? { encryption: 'encrypt' as const, encryptionRequired: true }
      : {}),
    ...(message && kind !== 'forward'
      ? {
          inReplyTo: message.messageId,
          references: [...(message.references || []), ...(message.messageId || [])],
          replyThreadId: message.threadId,
        }
      : {}),
    ...partial,
    html,
    text,
  }
  return draft
}
