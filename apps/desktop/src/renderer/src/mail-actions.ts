import {
  blankGmailDraft,
  parseRecipients,
  type GmailDraft,
  type NativeAttachment,
  type NativeBody,
  type StoredDraft,
} from './jmap-native'

export type ResponseMode = 'reply' | 'replyAll' | 'forward'
export type ComposeSeed = {
  mode: ResponseMode | 'new'
  draft: GmailDraft
  original?: { emailId: string; attachments: NativeAttachment[] }
  /** Rendering context only; the native plain-text wire body remains in the draft. */
  quoteHtml?: string | null
  /** Local rendering context, never sent as draft metadata. */
  source?: NativeBody
}
export const attachmentBytes = 8 * 1024 * 1024
export const attachmentCount = 8

function messageIdentifier(value: string) {
  return value.length <= 254 && /^<[!-~]+@[!-~]+>$/.test(value) && !/[<>]/.test(value.slice(1, -1))
}

function decodedName(raw: string) {
  return raw.replace(/[\x00-\x1f\x7f]/g, ' ').trim()
}

export function responseDraft(
  mode: ResponseMode,
  message: NativeBody,
  plainText: string,
  date: string,
  ownAddresses: string[] = [],
): ComposeSeed {
  const original = (message.subject || '').replace(/[\x00-\x1f\x7f]/g, ' ').trim()
  const replying = mode !== 'forward'
  const prefix = replying ? 'Re:' : 'Fwd:'
  const prefixed = (replying ? /^re:/i : /^(?:fwd?|fw):/i).test(original)
    ? original
    : `${prefix} ${original}`
  const source = message.from?.[0]
  const sender = source
    ? decodedName(source.name || source.email) || 'Unknown sender'
    : 'Unknown sender'
  const timestamp = date.trim()
  const snippet = plainText.trim().slice(0, 16000)
  const clipped = plainText.trim().length > snippet.length ? '\n[Original message shortened]' : ''
  const result = blankGmailDraft()
  result.subject = prefixed.trim().slice(0, 300)
  if (replying) {
    result.replySourceId = message.id
    const recipients = message.replyTo?.length ? message.replyTo : message.from
    result.recipient = (recipients ?? [])
      .filter((r) => parseRecipients(r.email)?.length === 1)
      .map((r) => r.email)
      .join(', ')
    if (mode === 'replyAll') {
      const seen = new Set(ownAddresses.map((email) => email.trim().toLowerCase()))
      const collect = (addresses: NonNullable<NativeBody['to']>) =>
        addresses.flatMap(({ email }) => {
          const key = email.trim().toLowerCase()
          if (seen.has(key) || parseRecipients(email)?.length !== 1) return []
          seen.add(key)
          return [email.trim()]
        })
      const to = collect([...(recipients ?? []), ...(message.to ?? [])])
      const cc = collect(message.cc ?? [])
      // A message addressed only through Cc still needs a primary recipient.
      if (!to.length && cc.length) to.push(cc.shift()!)
      result.recipient = to.join(', ')
      result.cc = cc.join(', ')
    }
    result.body = `\n\nOn ${timestamp ? timestamp + ', ' : ''}${sender} wrote:\n${snippet
      .split('\n')
      .map((line) => '> ' + line)
      .join('\n')}${clipped}`
    const id = message.messageId
    if (id && messageIdentifier(id)) {
      const references = [
        ...new Set(
          (message.references ?? []).filter((ref) => messageIdentifier(ref) && ref !== id),
        ),
      ].slice(-19)
      result.threading = { inReplyTo: id, references: [...references, id] }
    }
  } else {
    result.body = `\n\n---------- Forwarded message ----------\nFrom: ${sender}${source?.email && source.name ? ' <' + decodedName(source.email) + '>' : ''}\n${timestamp ? 'Date: ' + timestamp + '\n' : ''}Subject: ${original || '(No subject)'}\n\n${snippet}${clipped}`
  }
  return {
    mode,
    draft: result,
    source: message,
    ...(message.htmlBody ? { quoteHtml: message.htmlBody } : {}),
    ...(mode === 'forward' && message.attachments?.length
      ? { original: { emailId: message.id, attachments: message.attachments } }
      : {}),
  }
}

/**
 * The draft that already answers this email, brought up to date with where the email is now: its id
 * changes when it moves to another folder, while its Message-ID doesn't.
 */
export function savedReply(
  saved: readonly StoredDraft[],
  { draft: { replySourceId, threading } }: ComposeSeed,
): StoredDraft | undefined {
  if (!replySourceId) return undefined
  const found =
    saved.find(({ draft }) => draft.replySourceId === replySourceId) ??
    saved.find(({ draft }) => threading && draft.threading?.inReplyTo === threading.inReplyTo)
  return found && { ...found, draft: { ...found.draft, replySourceId } }
}

export function safeAttachmentName(value: string) {
  const sanitized = value
    .replace(/[\x00-\x1f\x7f/\\:*?"<>|\u202a-\u202e\u2066-\u2069]/g, '_')
    .trim()
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '')
    .slice(0, 160)
  // Prevent Windows device names from being used even if a provider supplies one.
  return !sanitized || /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(sanitized)
    ? 'attachment'
    : sanitized
}

export async function encodeAttachment(file: File) {
  const raw = new Uint8Array(await file.arrayBuffer())
  if (raw.byteLength > attachmentBytes) throw new Error('File too large')
  let binary = ''
  for (let pos = 0; pos < raw.length; pos += 16384) {
    binary += String.fromCharCode(...raw.subarray(pos, pos + 16384))
  }
  return {
    filename: safeAttachmentName(file.name),
    contentType: file.type || 'application/octet-stream',
    base64: btoa(binary),
  }
}
