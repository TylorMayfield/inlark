import type {
  GmailDraft,
  GmailRecipients,
  NativeAddress,
  NativeFolder,
  NativeMessage,
  NativeSend,
} from './contracts'

export const blankGmailDraft = (): GmailDraft => ({
  recipient: '',
  cc: '',
  bcc: '',
  subject: '',
  body: '',
  submissionPending: false,
})

export function normalizeGmailPassword(raw: string): string | null {
  const password = raw.replace(/[ \t\r\n]/g, '')
  return /^[a-z0-9]{16}$/i.test(password) ? password : null
}

export function parseRecipients(raw: string): NativeAddress[] | null {
  const emails = raw.split(/[,;]/).map((entry) => entry.trim())
  if (
    emails.length > 50 ||
    emails.some(
      (email) => email.length > 254 || !/^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/.test(email),
    )
  )
    return null
  return [...new Set(emails)].map((email) => ({ email }))
}

export function parseGmailRecipients(
  toRaw: string,
  ccRaw: string,
  bccRaw: string,
): { value: GmailRecipients } | { error: string } {
  const to = parseRecipients(toRaw)
  const cc = ccRaw.trim() ? parseRecipients(ccRaw) : []
  const bcc = bccRaw.trim() ? parseRecipients(bccRaw) : []
  if (!to || !cc || !bcc) return { error: 'Enter valid email addresses in To, Cc, and Bcc.' }
  const rawCount = [toRaw, ccRaw, bccRaw]
    .filter((value) => value.trim())
    .flatMap((value) => value.split(/[,;]/)).length
  const all = [...to, ...cc, ...bcc]
  if (rawCount > 50) return { error: 'Use at most 50 recipients across To, Cc, and Bcc.' }
  if (new Set(all.map(({ email }) => email.toLowerCase())).size !== rawCount)
    return { error: 'Enter each address only once across To, Cc, and Bcc.' }
  return { value: { to, cc, bcc } }
}

export function chooseFolder(folders: NativeFolder[], selected: string): string {
  if (selected && folders.some((folder) => folder.id === selected)) return selected
  return folders.find((folder) => folder.role === 'inbox')?.id ?? folders[0]?.id ?? ''
}

export function sendStatus(result: NativeSend): string {
  if (result.status === 'uncertain')
    return 'The server did not confirm the outcome. Check Sent or Outbox before sending again.'
  if (result.status === 'rejected')
    return 'The server rejected this send. Your message is still here.'
  return result.sentCopy === 'filed'
    ? 'Submitted to your mail server; a copy was filed in Sent.'
    : 'Submitted to your mail server. A copy in Sent could not be confirmed.'
}

export function messageGroups(messages: NativeMessage[], now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const yesterday = new Date(today)
  yesterday.setDate(yesterday.getDate() - 1)
  const buckets = new Map<string, NativeMessage[]>([
    ['Today', []],
    ['Yesterday', []],
    ['Earlier', []],
    ['Date unavailable', []],
  ])
  for (const message of messages) {
    const time = message.receivedAt ? Date.parse(message.receivedAt) : NaN
    const group = !Number.isFinite(time)
      ? 'Date unavailable'
      : time >= today.valueOf()
        ? 'Today'
        : time >= yesterday.valueOf()
          ? 'Yesterday'
          : 'Earlier'
    buckets.get(group)?.push(message)
  }
  return [...buckets].filter(([, entries]) => entries.length)
}
