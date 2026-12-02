import type { SmartCategory } from './smart-inbox'
import type { ScheduledEntry, ScheduledMessage } from './scheduled-mail'

export type NativeAddress = { name?: string | null; email: string }
export type NativeAccount = { id: string; name: string; isReadOnly: boolean }
export type NativeSession = { accounts: NativeAccount[]; primaryAccountId: string }
export type NativeFolder = {
  id: string
  name: string
  parentId: string | null
  role: string | null
  sortOrder: number
  totalEmails: number
  unreadEmails: number
}
export type NativeMessage = {
  id: string
  threadId: string
  threadSize?: number
  sent?: boolean
  subject?: string | null
  from?: NativeAddress[] | null
  to?: NativeAddress[] | null
  receivedAt?: string | null
  keywords?: Record<string, boolean>
  preview?: string | null
  hasAttachment: boolean
  smartCategory?: SmartCategory
  isImportant?: boolean
}
export type NativeAttachment = {
  id: string
  filename: string
  contentType: string
  size?: number | null
}
export type NativeAttachmentBytes = { filename: string; contentType: string; base64: string }
export type NativeThreading = { inReplyTo: string; references: string[] }
export type NativeBody = NativeMessage & {
  textBody?: string | null
  htmlBody?: string | null
  attachments?: NativeAttachment[]
  unsubscribe?: { host: string } | null
  messageId?: string | null
  replyTo?: NativeAddress[] | null
  references?: string[] | null
}
export type NativeConversation = { messages: NativeMessage[]; truncated: boolean }
export type NativeList = { position: number; total?: number | null; emails: NativeMessage[] }
export type CopyRecipients = { cc: NativeAddress[]; bcc: NativeAddress[] }
export type GmailSendOptions = Partial<CopyRecipients> & {
  attachments?: NativeAttachmentBytes[]
  threading?: NativeThreading
}
export type GmailRecipients = CopyRecipients & { to: NativeAddress[] }
export type NativeIdentity = Required<Pick<NativeAddress, 'email'>> & {
  id: string
  name?: string | null
}
export type NativeSend =
  | { status: 'submitted'; emailId: string | null; sentCopy: 'filed' | 'unknown' }
  | { status: 'rejected'; reason: string }
  | { status: 'uncertain'; reason: string }
export type NativeConnect = {
  serverUrl: string
  username: string
  password: string
  authMode: 'basic' | 'bearer'
}
type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>

export function nativeJmap(invoke: Invoke) {
  return {
    connect: (args: NativeConnect) => invoke<NativeSession>('jmap_connect', args),
    disconnect: () => invoke<void>('jmap_disconnect'),
    mailboxes: (accountId: string) =>
      invoke<{ state: string; mailboxes: NativeFolder[] }>('jmap_mailboxes', { accountId }),
    query: (
      accountId: string,
      mailboxId: string,
      position: number,
      limit: number,
      searchText?: string,
    ) =>
      invoke<NativeList>('jmap_email_query', {
        accountId,
        mailboxId,
        position,
        limit,
        ...(searchText ? { searchText } : {}),
      }),
    message: (accountId: string, emailId: string) =>
      invoke<NativeBody>('jmap_email_get', { accountId, emailId }),
    identities: (accountId: string) => invoke<NativeIdentity[]>('jmap_identities', { accountId }),
    send: (
      accountId: string,
      identityId: string,
      to: NativeAddress[],
      subject: string,
      textBody: string,
      _options?: GmailSendOptions,
    ) => invoke<NativeSend>('jmap_send', { accountId, identityId, to, subject, textBody }),
  }
}

function sendGmail(invoke: Invoke) {
  return (
    accountId: string,
    identityId: string,
    to: NativeAddress[],
    subject: string,
    textBody: string,
    options?: GmailSendOptions,
  ) =>
    invoke<NativeSend>('gmail_send', { accountId, identityId, to, subject, textBody, ...options })
}

export function nativeGmail(invoke: Invoke) {
  const client = nativeJmap((command, args) =>
    command === 'jmap_connect'
      ? invoke('gmail_connect', { username: args?.username, password: args?.password })
      : invoke(command.replace(/^jmap_/, 'gmail_'), args),
  )
  return {
    ...client,
    send: sendGmail(invoke),
    conversation: (accountId: string, emailId: string) =>
      invoke<NativeConversation>('gmail_conversation_get', { accountId, emailId }),
    attachment: (accountId: string, emailId: string, partId: string) =>
      invoke<NativeAttachmentBytes>('gmail_attachment_get', { accountId, emailId, partId }),
    setRead: (accountId: string, emailId: string, read: boolean) =>
      invoke<void>('gmail_set_read', { accountId, emailId, read }),
    archive: (accountId: string, emailId: string) =>
      invoke<void>('gmail_archive', { accountId, emailId }),
    unsubscribe: (accountId: string, emailId: string, expectedHost: string) =>
      invoke<void>('gmail_unsubscribe', { accountId, emailId, expectedHost }),
  }
}

export type FollowUpMode = 'follow_up' | 'waiting_reply'
export type FollowUp = {
  id: string
  emailId: string
  subject: string
  from: NativeAddress[]
  receivedAt: string | null
  dueAt: number
  mode: FollowUpMode
}

export function nativeGmailFollowUp(invoke: Invoke) {
  return {
    list: (accountId: string) => invoke<FollowUp[]>('gmail_followup_list', { accountId }),
    add: (accountId: string, emailId: string, days: number, mode: FollowUpMode) =>
      invoke<FollowUp[]>('gmail_followup_add', { accountId, emailId, days, mode }),
    dismiss: (accountId: string, id: string) =>
      invoke<FollowUp[]>('gmail_followup_dismiss', { accountId, id }),
    resolve: (accountId: string, id: string) =>
      invoke<string>('gmail_followup_resolve', { accountId, id }),
    check: (accountId: string, id: string) =>
      invoke<FollowUp[]>('gmail_followup_check', { accountId, id }),
  }
}

export function nativeGmailSchedule(invoke: Invoke) {
  return {
    list: (accountId: string) => invoke<ScheduledEntry[]>('gmail_schedule_list', { accountId }),
    add: (value: ScheduledMessage) => invoke<ScheduledEntry[]>('gmail_schedule_add', value),
    cancel: (accountId: string, id: string) =>
      invoke<ScheduledEntry[]>('gmail_schedule_cancel', { accountId, id }),
    remove: (accountId: string, id: string) =>
      invoke<ScheduledEntry[]>('gmail_schedule_remove', { accountId, id }),
    tick: (accountId: string) => invoke<ScheduledEntry[]>('gmail_schedule_tick', { accountId }),
    reconcile: (accountId: string, id: string) =>
      invoke<ScheduledEntry[]>('gmail_schedule_reconcile', { accountId, id }),
  }
}

export type GmailDraft = {
  recipient: string
  cc: string
  bcc: string
  subject: string
  body: string
  submissionPending: boolean
  threading?: NativeThreading
}

export const blankGmailDraft = (): GmailDraft => ({
  recipient: '',
  cc: '',
  bcc: '',
  subject: '',
  body: '',
  submissionPending: false,
})

export function nativeGmailDrafts(invoke: Invoke) {
  return {
    supported: () => invoke<boolean>('gmail_drafts_supported'),
    load: (accountId: string) => invoke<GmailDraft | null>('gmail_draft_load', { accountId }),
    save: (accountId: string, draft: GmailDraft) =>
      invoke<void>('gmail_draft_save', { accountId, draft }),
    clear: (accountId: string, allowPending: boolean, expectedDraft?: GmailDraft) =>
      invoke<void>('gmail_draft_clear', {
        accountId,
        allowPending,
        ...(expectedDraft ? { expectedDraft } : {}),
      }),
  }
}

export function normalizeGmailPassword(raw: string): string | null {
  const password = raw.replace(/[ \t\r\n]/g, '')
  return /^[a-z0-9]{16}$/i.test(password) ? password : null
}

export type NativeJmap = ReturnType<typeof nativeJmap>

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
