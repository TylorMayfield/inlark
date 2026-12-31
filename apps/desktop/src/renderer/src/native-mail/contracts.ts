// Data and service contracts only. No React, transport, or platform imports.
export type SmartCategory = 'people' | 'notifications' | 'newsletters'

export type NativeAddress = { name?: string | null; email: string }
export type NativeAccount = {
  id: string
  name: string
  isReadOnly: boolean
  provider?: NativeMailProvider
}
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
  cc?: NativeAddress[] | null
  to?: NativeAddress[] | null
  receivedAt?: string | null
  keywords?: Record<string, boolean>
  preview?: string | null
  hasAttachment: boolean
  /** Verified mailing-list action from headers, available before opening the message. */
  unsubscribe?: { host: string } | null
  smartCategory?: SmartCategory
  isImportant?: boolean
}
export type NativeAttachment = {
  id: string
  filename: string
  contentType: string
  size?: number | null
  /** How the message’s HTML refers to this part, when it shows it in place. */
  contentId?: string
  /** Contents that came with the message, as Base64. Only small calendar files have this. */
  data?: string
}
export type NativeAttachmentBytes = { filename: string; contentType: string; base64: string }
export type NativeThreading = { inReplyTo: string; references: string[] }
export type NativeBody = NativeMessage & {
  textBody?: string | null
  htmlBody?: string | null
  attachments?: NativeAttachment[]
  messageId?: string | null
  replyTo?: NativeAddress[] | null
  references?: string[] | null
}
export type NativeConversation = { messages: NativeMessage[]; truncated: boolean }
export type NativeList = {
  position: number
  total?: number | null
  emails: NativeMessage[]
  /** When the app asked for this list; local edits to saved data leave it unchanged. */
  requestedAt?: number
  /** For combined accounts: the ones that failed, whose rows are the last ones saved. */
  failed?: string[]
  /** For combined accounts: every one whose rows are not from this request, failed or slow. */
  missing?: string[]
}
export type CopyRecipients = { cc: NativeAddress[]; bcc: NativeAddress[] }
export type GmailSendOptions = Partial<CopyRecipients> & {
  attachments?: NativeAttachmentBytes[]
  threading?: NativeThreading
  /** The saved draft being sent, cleared once the message is accepted. */
  draftId?: string
}
export type GmailRecipients = CopyRecipients & { to: NativeAddress[] }
export type NativeIdentity = Required<Pick<NativeAddress, 'email'>> & {
  id: string
  name?: string | null
  /** The account this address sends from, when several are combined. */
  accountId?: string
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
  remember?: boolean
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

export type GmailDraft = {
  recipient: string
  cc: string
  bcc: string
  subject: string
  body: string
  submissionPending: boolean
  threading?: NativeThreading
  replySourceId?: string
}

export type ScheduledMessage = {
  accountId: string
  identityId: string
  recipients: GmailRecipients
  subject: string
  body: string
  sendAt: number
}

export type OutboxState =
  'queued' | 'sending' | 'submitted' | 'rejected' | 'uncertain' | 'cancelled'
export type ScheduledEntry = Omit<ScheduledMessage, 'accountId'> & {
  id: string
  state: OutboxState
  confirmedInSent: boolean
}

/** Provider-neutral operations shared by the desktop mail workspace. */
export interface NativeMailClient {
  connect(args: NativeConnect): Promise<NativeSession>
  disconnect(accountId?: string): Promise<void>
  mailboxes(accountId: string): Promise<{ state: string; mailboxes: NativeFolder[] }>
  query(
    accountId: string,
    mailboxId: string,
    position: number,
    limit: number,
    searchText?: string,
  ): Promise<NativeList>
  /** The newest mail in one request, for clients that can do better than reading page by page. */
  recent?(
    accountId: string,
    mailboxId: string,
    limit: number,
    searchText?: string,
  ): Promise<NativeList>
  message(accountId: string, emailId: string): Promise<NativeBody>
  identities(accountId: string): Promise<NativeIdentity[]>
  send(
    accountId: string,
    identityId: string,
    to: NativeAddress[],
    subject: string,
    textBody: string,
    options?: GmailSendOptions,
  ): Promise<NativeSend>
}

/** Opaque to the UI: handed back to the provider to reverse an archive or Trash. */
export type UndoReceipt = {
  trashed: boolean
  folder: string
  messageIds: string[]
  /** The account the mail moved in, when several are combined. */
  accountId?: string
}

/** Optional Gmail operations are explicit; a JMAP client need not pretend to support them. */
export interface NativeGmailClient extends NativeMailClient {
  openAppPasswordSettings?(): Promise<void>
  restore(): Promise<NativeSession | null>
  conversation(accountId: string, emailId: string): Promise<NativeConversation>
  /** The newest email of a conversation, from its number in Gmail. */
  findConversation(accountId: string, threadKey: string): Promise<string>
  attachment(accountId: string, emailId: string, partId: string): Promise<NativeAttachmentBytes>
  /** Sends an answer the organizer's calendar can read. Leaves the account's drafts alone. */
  answerInvite(
    accountId: string,
    to: string,
    subject: string,
    textBody: string,
    calendar: string,
  ): Promise<NativeSend>
  setRead(accountId: string, emailId: string, read: boolean, conversation?: boolean): Promise<void>
  setStarred(
    accountId: string,
    emailId: string,
    starred: boolean,
    conversation?: boolean,
  ): Promise<void>
  archive(accountId: string, emailId: string, conversation?: boolean): Promise<UndoReceipt | null>
  trash(accountId: string, emailId: string, conversation?: boolean): Promise<UndoReceipt | null>
  undo(accountId: string, receipt: UndoReceipt): Promise<void>
  unsubscribe(accountId: string, emailId: string, expectedHost: string): Promise<void>
}

/** The id is empty for the draft an account kept before it could have several. */
export type StoredDraft = { id: string; draft: GmailDraft }

/** An account can have any number of drafts, each saved under an id of its own. */
export interface NativeDraftStore {
  supported(): Promise<boolean>
  /** The last one written comes first. */
  list(accountId: string): Promise<StoredDraft[]>
  load(accountId: string, draftId: string): Promise<GmailDraft | null>
  save(accountId: string, draftId: string, draft: GmailDraft): Promise<void>
  clear(
    accountId: string,
    draftId: string,
    allowPending: boolean,
    expectedDraft?: GmailDraft,
  ): Promise<void>
}

export interface NativeScheduleStore {
  list(accountId: string): Promise<ScheduledEntry[]>
  add(value: ScheduledMessage): Promise<ScheduledEntry[]>
  cancel(accountId: string, id: string): Promise<ScheduledEntry[]>
  remove(accountId: string, id: string): Promise<ScheduledEntry[]>
  tick(accountId: string): Promise<ScheduledEntry[]>
  reconcile(accountId: string, id: string): Promise<ScheduledEntry[]>
}

export interface NativeFollowUpStore {
  list(accountId: string): Promise<FollowUp[]>
  add(accountId: string, emailId: string, days: number, mode: FollowUpMode): Promise<FollowUp[]>
  dismiss(accountId: string, id: string): Promise<FollowUp[]>
  resolve(accountId: string, id: string): Promise<string>
  check(accountId: string, id: string): Promise<FollowUp[]>
}

export type SavedField = 'any' | 'from' | 'to' | 'subject' | 'body' | 'file'
/** Words in a row. The last one can be the beginning of a word, unless it is exact. */
export type SavedTerm = { field: SavedField; text: string; exact?: boolean }
/** One of these must be in the email, or with `not`, none of them. */
export type SavedClause = { any: SavedTerm[]; not?: boolean }
export type SavedQuery = {
  all: SavedClause[]
  /** Seconds since 1970. */
  after?: number
  before?: number
  attachment?: boolean
  read?: boolean
  starred?: boolean
  important?: boolean
  /** Leaves out automated mail, except from the user's own conversations and these senders. */
  people?: string[]
}
export type SavedMailAccount = {
  accountId: string
  phase: 'working' | 'ready' | 'limited' | 'waiting' | 'disk_full' | 'unavailable'
  /** Emails that can be found by who and what, and how many still need fetching. */
  saved: number
  remaining: number
  /** Everything has been saved once. New mail follows within a minute. */
  whole: boolean
  bytes: number
}
export type SavedMailStatus = { enabled: boolean; accounts: SavedMailAccount[] }

/** The copy of each account's mail on this device. Searching it never uses the network. */
export interface NativeSavedMail {
  status(): Promise<SavedMailStatus>
  /** Turning it off deletes every copy. */
  setEnabled(enabled: boolean): Promise<void>
  search(accountId: string, query: SavedQuery, position: number, limit: number): Promise<NativeList>
  /** The words of an email found by searching, when it is saved. */
  text(accountId: string, emailId: string): Promise<string | null>
}

/** One sender's mail in an account's inbox. Starred mail isn't counted, because it always stays. */
export type SenderMail = {
  address: string
  name?: string | null
  total: number
  unread: number
  latestAt: number
  /** The email whose verified unsubscribe action `host` answers. */
  emailId?: string | null
  host?: string | null
}
/** A sender whose mail is archived as it arrives, from this time on. */
export type KeptOut = { sender: string; since: number }
export interface NativeSenderStore {
  /** The senders with the most mail in the inbox, or just the one asked about. */
  scan(accountId: string, sender?: string): Promise<SenderMail[]>
  /** Archives everything from one sender. `left` is what couldn't be confirmed. */
  clear(accountId: string, sender: string): Promise<{ receipt: UndoReceipt | null; left: number }>
  keptOut(accountId: string): Promise<KeptOut[]>
  keepOut(accountId: string, sender: string): Promise<KeptOut[]>
  letIn(accountId: string, sender: string): Promise<KeptOut[]>
  /** Archives new mail from the senders kept out, and says how much there was. */
  tick(accountId: string): Promise<number>
}

/** People saved on this device. */
export interface NativePeople {
  list(): Promise<NativeAddress[]>
}

export type ProjectItem = { kind: 'conversation'; threadKey: string; subject: string }
export type Project = { id: string; name: string; items: ProjectItem[] }
export type ProjectDirectory = { projects: Project[] }
export type ProjectEdit =
  | { kind: 'create'; id: string; name: string }
  | { kind: 'rename'; projectId: string; name: string }
  | { kind: 'delete'; projectId: string }
  | { kind: 'unlink'; projectId: string; threadKey: string }
export interface NativeProjectStore {
  list(accountId: string): Promise<ProjectDirectory>
  edit(accountId: string, edit: ProjectEdit): Promise<ProjectDirectory>
  link(
    accountId: string,
    projectId: string,
    emailId: string,
    subject: string,
  ): Promise<ProjectDirectory>
  open(accountId: string, projectId: string, threadKey: string): Promise<string>
}

/** The system's own notifications, and what a click on one opens. */
export interface NativeMailAlerts {
  show(alert: { id: string; title: string; account: string; text: string }): Promise<void>
  listen(open: (id: string) => void): Promise<void>
}

export interface NativeMailServices {
  jmap: NativeMailClient
  gmail: NativeGmailClient
  drafts: NativeDraftStore
  schedule: NativeScheduleStore
  followUp: NativeFollowUpStore
  people?: NativePeople
  /** Missing where mail isn't copied to this device, such as JMAP. */
  saved?: NativeSavedMail
  alerts?: NativeMailAlerts
  senders?: NativeSenderStore
  /** These two fall back to the desktop's own commands. */
  projects?: NativeProjectStore
  cleanup?: Invoke
  /** The accounts behind a combined mailbox. */
  accounts?: readonly NativeAccount[]
}

export type NativeMailProvider = 'gmail' | 'jmap'
/** Compatibility name for callers that predate the shared provider contract. */
export type NativeJmap = NativeMailClient
export type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>
