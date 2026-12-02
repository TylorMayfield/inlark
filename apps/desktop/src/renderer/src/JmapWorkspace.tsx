import { CalendarWorkspace } from './CalendarWorkspace'
import { ProjectLink, ProjectsPanel } from './Projects'
import {
  Archive,
  BadgeCheck,
  Calendar,
  Check,
  Download,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  FileText,
  Folder,
  Inbox,
  Key,
  List,
  Mail as MailGlyph,
  MailMinus,
  MailForward,
  Paperclip,
  RefreshCw,
  Reply,
  MailOpen,
  Rows3,
  Search,
  Send,
  ShieldX,
  SlidersHorizontal,
  SquarePen,
  Star,
  Terminal,
  Trash2,
  UserRound,
  X,
  type IconComponent,
} from '@inlark/ui/icons'
import { Wordmark } from '@inlark/ui/components/wordmark'
import appIcon from '../../../resources/icon-mark.svg?no-inline'
import { invoke } from '@tauri-apps/api/core'
import { convert } from 'html-to-text'
import { NativeMailBody } from './NativeMailBody'
import { ContactsDirectory } from './ContactsDirectory'
import { GmailDraftsPanel } from './GmailDraftsPanel'
import { buildGmailSearch, emptyGmailFilters, gmailSearchFolder } from './gmail-search'
import { CodexEmailBridge, makeCodexEmailContext } from './codex-email'
import { SenderCleanupPanel, useSenderCleanup } from './SenderCleanup'
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import {
  blankGmailDraft,
  chooseFolder,
  messageGroups,
  nativeGmail,
  nativeGmailDrafts,
  nativeGmailFollowUp,
  nativeGmailSchedule,
  nativeJmap,
  normalizeGmailPassword,
  parseRecipients,
  parseGmailRecipients,
  sendStatus,
  type GmailDraft,
  type FollowUp,
  type FollowUpMode,
  type GmailRecipients,
  type NativeAddress,
  type NativeAttachment,
  type NativeAttachmentBytes,
  type NativeBody,
  type NativeConversation,
  type NativeConnect,
  type NativeFolder,
  type NativeIdentity,
  type NativeJmap,
  type NativeList,
  type NativeMessage,
  type NativeSession,
} from './jmap-native'

import {
  smartCategories,
  smartGroups,
  smartSender,
  type SenderRule,
  type SmartGroup,
  type SmartMode,
} from './smart-inbox'

import {
  canCheckSent,
  findSentCheck,
  scheduleHorizon,
  scheduledTime,
  type ScheduledEntry,
  type ScheduledMessage,
  type OutboxState,
} from './scheduled-mail'

import {
  attachmentBytes,
  attachmentCount,
  encodeAttachment,
  responseDraft,
  safeAttachmentName,
  type ComposeSeed,
  type ResponseMode,
} from './mail-actions'

import { FollowUpEditor, FollowUpList } from './FollowUpControls'
import { dueFollowUps, followUpMessageFilter } from './follow-up'
import {
  conversationPageSize,
  conversationTimeline,
  visibleConversation,
} from './gmail-conversation'

const jmap = nativeJmap(invoke)
const gmail = nativeGmail(invoke)
const gmailDrafts = nativeGmailDrafts(invoke)
const gmailSchedule = nativeGmailSchedule(invoke)
const gmailFollowUp = nativeGmailFollowUp(invoke)
type Provider = 'gmail' | 'jmap'
const pageSize = 30
const smartSections: Record<SmartGroup, [string, IconComponent]> = {
  priority: ['Priority', BadgeCheck],
  starred: ['Starred', Star],
  people: ['People', UserRound],
  notifications: ['Notifications', MailGlyph],
  newsletters: ['Newsletters', FileText],
  seen: ['Seen', Check],
}
const inboxModes: [SmartMode, string, IconComponent][] = [
  ['classic', 'All messages', List],
  ['unread', 'Unread', Rows3],
  ['focused', 'Focused', SlidersHorizontal],
]
const focusGroups = new Set<SmartGroup>(['priority', 'people'])
const unreadGroups = new Set<SmartGroup>([
  'priority',
  'starred',
  'people',
  'notifications',
  'newsletters',
])
const avatarColors = [
  'bg-violet-500/15 text-violet-600 dark:text-violet-300',
  'bg-blue-500/15 text-blue-600 dark:text-blue-300',
  'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  'bg-orange-500/15 text-orange-700 dark:text-orange-300',
]

const button =
  'rounded-md border border-border-strong bg-surface px-3 py-1.5 text-sm font-medium hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2'
const primary = button + ' border-primary/45 text-primary'
const input =
  'w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm text-foreground focus-visible:outline-2'
const label = 'grid gap-1.5 text-sm font-medium'
const muted = 'text-sm text-muted'

type Result<T> = { key: string; value?: T; error?: true; errorMessage?: string }

function useRemote<T>(key: string, run: () => Promise<T>): Result<T> {
  const [result, setResult] = useState<Result<T>>({ key: '' })
  const fn = useRef(run)
  useEffect(() => {
    fn.current = run
  }, [run])
  useEffect(() => {
    if (!key) return
    let active = true
    Promise.resolve()
      .then(() => fn.current())
      .then(
        (value) => {
          if (active) setResult({ key, value })
        },
        (reason: unknown) => {
          if (active)
            setResult({
              key,
              error: true,
              errorMessage:
                typeof reason === 'string'
                  ? reason
                  : reason instanceof Error
                    ? reason.message
                    : undefined,
            })
        },
      )
    return () => {
      active = false
    }
  }, [key])
  return result.key === key ? result : { key }
}

function addresses(list?: NativeAddress[] | null): string {
  return (
    list
      ?.map(({ name, email }) => (name && name !== email ? `${name} <${email}>` : email))
      .join(', ') || 'Unknown sender'
  )
}
function when(date?: string | null): string {
  if (!date) return ''
  const parsed = new Date(date)
  return Number.isNaN(parsed.valueOf()) ? '' : parsed.toLocaleString()
}
const roleIcons = new Map<string, IconComponent>([
  ['inbox', Inbox],
  ['sent', Send],
  ['drafts', FileText],
  ['archive', Archive],
  ['junk', ShieldX],
  ['trash', Trash2],
  ['flagged', Star],
  ['starred', Star],
  ['important', Star],
])

function dateChip(date?: string | null): string {
  if (!date) return ''
  const parsed = new Date(date)
  if (Number.isNaN(parsed.valueOf())) return ''
  const today = new Date()
  return parsed.toDateString() === today.toDateString()
    ? parsed.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : parsed.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

function initials(address?: NativeAddress): string {
  const words = (address?.name || address?.email.split('@')[0] || '')
    .split(/[ ._-]+/)
    .filter(Boolean)
  return (
    words
      .slice(0, 2)
      .map((word) => Array.from(word)[0])
      .join('')
      .toUpperCase() || '?'
  )
}

function MessageRow({
  item,
  picked,
  choose,
}: {
  item: NativeMessage
  picked: boolean
  choose: () => void
}) {
  const unread = item.keywords !== undefined && !item.keywords.$seen
  const address = item.from?.[0]
  const sender = address?.name || address?.email || 'Unknown sender'
  let hue = 0
  for (const char of sender) hue = (hue + char.charCodeAt(0)) % avatarColors.length

  return (
    <li className="border-b border-border/60 even:bg-raised/15 last:border-b-0">
      <button
        type="button"
        onClick={choose}
        data-mail-row={item.id}
        aria-pressed={picked}
        title={item.subject || '(No subject)'}
        className={
          'grid min-h-[39px] w-full grid-cols-[7px_20px_clamp(54px,11cqw,105px)_minmax(0,1fr)_auto] items-center gap-2.5 px-4 py-1 text-left text-[12px] hover:bg-hover focus-visible:outline-2 md:px-4 ' +
          (picked ? 'bg-selected ring-1 ring-inset ring-primary/25' : '')
        }
      >
        <span className="grid place-items-center">
          {unread && (
            <span className="size-1.5 rounded-full bg-primary" role="img" aria-label="Unread" />
          )}
        </span>
        <span
          aria-hidden
          className={
            'grid size-5 place-items-center rounded-md text-[8px] font-semibold ring-1 ring-inset ring-white/5 ' +
            avatarColors[hue]
          }
        >
          {initials(address)}
        </span>
        <span className={`truncate ${unread ? 'font-semibold text-strong' : 'text-foreground'}`}>
          {sender}
        </span>
        <span className="flex min-w-0 items-baseline gap-2 overflow-hidden whitespace-nowrap">
          <span
            className={`min-w-0 shrink-[0.35] truncate ${unread ? 'font-semibold text-strong' : 'text-foreground'}`}
          >
            {item.subject || '(No subject)'}
          </span>
          {(item.threadSize ?? 0) > 1 && (
            <span
              className="shrink-0 rounded bg-raised px-1.5 text-[10px] tabular-nums text-muted"
              aria-label={`${item.threadSize} inbox messages in this conversation`}
            >
              {item.threadSize}
            </span>
          )}
          {item.preview && <span className="min-w-0 truncate text-muted">{item.preview}</span>}
        </span>
        <span className="flex shrink-0 items-center justify-end gap-2 text-[10px] tabular-nums text-muted">
          {item.hasAttachment && <Paperclip size={12} aria-label="Has attachments" />}
          <span className="w-12 shrink-0 text-right">{dateChip(item.receivedAt)}</span>
          <span className="grid size-3 shrink-0 place-items-center">
            {item.keywords?.$flagged === true && (
              <Star size={12} className="text-star" aria-label="Starred" />
            )}
          </span>
        </span>
      </button>
    </li>
  )
}

function SmartSection({
  group,
  entries,
  defaultOpen,
  selected,
  choose,
}: {
  group: SmartGroup
  entries: NativeMessage[]
  defaultOpen: boolean
  selected: string
  choose: (id: string) => void
}) {
  const [open, setOpen] = useState(defaultOpen)
  const [name, Icon] = smartSections[group]
  const unread = entries.filter((entry) => entry.keywords && !entry.keywords.$seen).length
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <section aria-label={name} className="border-b border-border-strong/70 last:border-b-0">
      <h3 className="sticky top-0 z-10">
        <button
          type="button"
          className="flex w-full items-center gap-2 bg-sidebar px-4 py-2 text-left text-xs font-semibold hover:bg-hover focus-visible:outline-2"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <Chevron size={13} className="text-muted" aria-hidden />
          <Icon
            size={15}
            className={group === 'priority' ? 'text-primary' : 'text-muted'}
            aria-hidden
          />
          {name}
          <span className="ml-auto text-[10px] font-normal tabular-nums text-muted">
            {entries.length} {entries.length === 1 ? 'message' : 'messages'}
            {unread > 0 ? ` · ${unread} unread` : ''}
          </span>
        </button>
      </h3>
      {open && (
        <ul>
          {entries.map((item) => (
            <MessageRow
              key={item.id}
              item={item}
              picked={selected === item.id}
              choose={() => choose(item.id)}
            />
          ))}
        </ul>
      )}
    </section>
  )
}

function messageText(message: NativeBody): string {
  if (message.textBody?.trim()) return message.textBody
  if (message.htmlBody) {
    try {
      return convert(message.htmlBody, {
        wordwrap: false,
        selectors: [
          { selector: 'a', options: { ignoreHref: true } },
          { selector: 'img', format: 'skip' },
        ],
        limits: { maxInputLength: 1_000_000, maxDepth: 60, maxChildNodes: 25000 },
      })
    } catch {
      /* Safe fallback for unsupported markup. */
    }
  }
  return message.preview || 'No readable body was returned.'
}

function Connect({
  client,
  complete,
  back,
  provider,
  setProvider,
  contacts,
  calendar,
}: {
  client: NativeJmap
  complete: (session: NativeSession) => void
  back: () => void
  contacts?: () => void
  calendar?: () => void
  provider: Provider
  setProvider?: (value: Provider) => void
}) {
  const [authMode, setAuthMode] = useState<NativeConnect['authMode']>('basic')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const busy = useRef(false)
  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy.current) return
    const form = event.currentTarget
    const data = new FormData(form)
    const passwordField = form.elements.namedItem('secret') as HTMLInputElement
    const password = passwordField.value
    passwordField.value = ''
    let serverUrl = ''
    const secret = provider === 'gmail' ? normalizeGmailPassword(password) : password
    if (!secret) {
      setError('Enter the 16-character Google app password, not your Google Account password.')
      return
    }
    if (provider === 'jmap') {
      try {
        const parsed = new URL(String(data.get('serverUrl') || '').trim())
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash)
          throw new Error()
        serverUrl = parsed.href
      } catch {
        setError('Enter an HTTPS JMAP session URL without embedded credentials or a fragment.')
        return
      }
    }
    busy.current = true
    setPending(true)
    setError('')
    try {
      const session = await client.connect({
        serverUrl,
        username: String(data.get('username') || '').trim(),
        password: secret,
        authMode: provider === 'gmail' ? 'basic' : authMode,
      })
      if (!session.accounts.length) {
        await client.disconnect()
        setError('The server did not return an accessible mail account.')
        return
      }
      complete(session)
    } catch {
      setError(
        provider === 'gmail'
          ? 'Could not connect to Gmail. Check your email and app password. Your account may not allow app passwords.'
          : 'Could not connect. Check the JMAP session URL and your app password or API token.',
      )
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  return (
    <main className="grid h-full overflow-auto place-items-center px-6 py-10">
      <div className="w-full max-w-md grid gap-5">
        <header>
          <div className="mb-4 flex items-center gap-2">
            <img src={appIcon} alt="" className="size-8" />
            <p className="text-xs uppercase tracking-widest text-muted">inlark · Rust desktop</p>
          </div>
          <h1 className="mt-1 text-2xl font-semibold">
            {provider === 'gmail' ? 'Connect Gmail' : 'Connect a JMAP account'}
          </h1>
          <p className={muted + ' mt-2'}>
            {provider === 'gmail'
              ? 'Use a Google app password. Two-Step Verification must be on, and some managed accounts don’t allow app passwords.'
              : 'Use the session URL from your mail provider.'}{' '}
            Credentials stay in memory for this session and are never saved.
          </p>
        </header>
        <form className="grid gap-4" onSubmit={connect} autoComplete="off">
          {setProvider && (
            <label className={label}>
              Provider
              <select
                className={input}
                value={provider}
                disabled={pending}
                onChange={(e) => {
                  setProvider(e.target.value === 'jmap' ? 'jmap' : 'gmail')
                  setError('')
                }}
              >
                <option value="gmail">Gmail</option>
                <option value="jmap">Other JMAP provider</option>
              </select>
            </label>
          )}
          {provider === 'jmap' && (
            <>
              <label className={label}>
                JMAP session URL
                <input
                  className={input}
                  name="serverUrl"
                  type="url"
                  placeholder="https://mail.example.net/jmap/session"
                  maxLength={2048}
                  required
                  disabled={pending}
                />
              </label>
              <label className={label}>
                Authentication
                <select
                  className={input}
                  disabled={pending}
                  value={authMode}
                  onChange={(e) => setAuthMode(e.target.value === 'bearer' ? 'bearer' : 'basic')}
                >
                  <option value="basic">Username and app password</option>
                  <option value="bearer">API token (Bearer)</option>
                </select>
              </label>
            </>
          )}
          {(provider === 'gmail' || authMode === 'basic') && (
            <label className={label}>
              {provider === 'gmail' ? 'Gmail address' : 'Username'}
              <input
                key={provider}
                type={provider === 'gmail' ? 'email' : 'text'}
                className={input}
                name="username"
                maxLength={320}
                required
                disabled={pending}
                autoComplete="off"
                spellCheck={false}
              />
            </label>
          )}
          <label className={label}>
            {provider === 'gmail'
              ? 'Google app password'
              : authMode === 'basic'
                ? 'App password'
                : 'API token'}
            <input
              key={provider + authMode}
              className={input}
              name="secret"
              type="password"
              maxLength={4096}
              autoComplete="off"
              required
              disabled={pending}
            />
          </label>
          {error && (
            <p role="alert" className={muted}>
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button className={primary} disabled={pending} type="submit">
              <Key size={15} className="mr-1 inline-block" aria-hidden />
              {pending ? 'Connecting…' : 'Connect'}
            </button>
            <button className={button} disabled={pending} type="button" onClick={back}>
              Back to sample inbox
            </button>
            {calendar && (
              <button className={button} disabled={pending} type="button" onClick={calendar}>
                <Calendar size={15} className="mr-1 inline-block" aria-hidden /> Calendar
              </button>
            )}
            {contacts && (
              <button className={button} disabled={pending} type="button" onClick={contacts}>
                Contacts
              </button>
            )}
          </div>
        </form>
        <p className={muted}>
          Gmail attachments are optional. Plain-text draft recovery stays on this device on macOS
          and Linux.
        </p>
      </div>
    </main>
  )
}

function attachmentData(value: NativeAttachmentBytes) {
  if (value.base64.length > 4 * Math.ceil(attachmentBytes / 3))
    throw new Error('File exceeds limit')
  const binary = atob(value.base64)
  if (binary.length > attachmentBytes) throw new Error('File exceeds limit')
  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

function FileDownload({
  accountId,
  emailId,
  file,
}: {
  accountId: string
  emailId: string
  file: NativeAttachment
}) {
  const [download, setDownload] = useState<{ url: string; filename: string } | null>(null)
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle')
  const inFlight = useRef(false)
  const active = useRef(true)
  const currentUrl = useRef<string | undefined>(undefined)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
      if (currentUrl.current) URL.revokeObjectURL(currentUrl.current)
    }
  }, [])
  async function prepare() {
    if (inFlight.current) return
    inFlight.current = true
    setStatus('loading')
    try {
      const data = await gmail.attachment(accountId, emailId, file.id)
      if (!active.current) return
      const bytes = attachmentData(data)
      if (currentUrl.current) URL.revokeObjectURL(currentUrl.current)
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }))
      currentUrl.current = url
      setDownload({ url, filename: safeAttachmentName(data.filename || file.filename) })
      setStatus('idle')
    } catch {
      if (active.current) setStatus('error')
    } finally {
      inFlight.current = false
    }
  }
  const label = safeAttachmentName(file.filename)
  return (
    <li className="flex flex-wrap items-center gap-2 rounded-md border border-border-strong px-2.5 py-2 text-xs">
      <Paperclip size={15} className="shrink-0 text-muted" aria-hidden />
      <span className="min-w-0 flex-1 break-all">{label}</span>
      {download ? (
        <a
          className={button + ' text-xs'}
          href={download.url}
          download={download.filename}
          aria-label={`Save ${label}`}
        >
          <Download size={13} className="mr-1 inline-block" aria-hidden /> Save file
        </a>
      ) : (
        <button
          type="button"
          className={button + ' text-xs'}
          onClick={() => void prepare()}
          disabled={status === 'loading'}
          aria-label={`Prepare download for ${label}`}
        >
          {status === 'loading' ? 'Preparing…' : 'Download'}
        </button>
      )}
      {status === 'error' && (
        <p className="basis-full text-muted" role="alert">
          Could not prepare this attachment. It may be over the 8 MB limit.
        </p>
      )}
    </li>
  )
}

function Composer({
  client,
  accountId,
  identities,
  close,
  onSent,
  busyChange,
  loadedDraft,
  seed,
  gmailMode,
  scheduleMessage,
}: {
  client: NativeJmap
  accountId: string
  identities: NativeIdentity[]
  close: () => void
  onSent: (text: string) => void
  busyChange: (busy: boolean) => void
  loadedDraft?: GmailDraft | null
  seed?: ComposeSeed
  gmailMode: boolean
  scheduleMessage?: (value: ScheduledMessage, expectedDraft?: GmailDraft) => Promise<boolean>
}) {
  const [identity, setIdentity] = useState(identities[0]?.id || '')
  const [draft, setDraft] = useState<GmailDraft>(() => ({
    ...blankGmailDraft(),
    ...(loadedDraft ?? seed?.draft),
  }))
  const local = loadedDraft !== undefined
  const { recipient, cc, bcc, subject, body } = draft
  const [showCopies, setShowCopies] = useState(!!(cc || bcc))
  const [files, setFiles] = useState<File[]>([])
  const [includedOriginals, setIncludedOriginals] = useState(false)
  const originalAttachments = loadedDraft ? undefined : seed?.original
  const [showSchedule, setShowSchedule] = useState(false)
  const [sendTime, setSendTime] = useState('')
  const [status, setStatus] = useState(
    loadedDraft?.submissionPending
      ? 'The last send may have succeeded. Check Gmail Sent before discarding this draft or sending again.'
      : seed && loadedDraft
        ? 'Your other draft is still open. Finish it or discard it, then try again.'
        : '',
  )
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(loadedDraft?.submissionPending ?? false)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>(
    loadedDraft ? 'saved' : 'idle',
  )
  const queue = useRef<Promise<void>>(Promise.resolve())
  const sequence = useRef(0)
  const latest = useRef(draft)
  const sending = useRef(false)
  const parsed = gmailMode ? parseGmailRecipients(recipient, cc, bcc) : null
  const to = parsed ? ('value' in parsed ? parsed.value.to : null) : parseRecipients(recipient)
  const recipients: GmailRecipients | null =
    parsed && 'value' in parsed ? parsed.value : to ? { to, cc: [], bcc: [] } : null
  const checkedTime = sendTime ? scheduledTime(sendTime) : null
  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const hasDraft = (value: GmailDraft) =>
    !!(
      value.recipient ||
      value.cc ||
      value.bcc ||
      value.subject ||
      value.body ||
      value.submissionPending
    )

  function autosave(changes: Partial<GmailDraft>) {
    const value = { ...latest.current, ...changes }
    latest.current = value
    setDraft(value)
    if (!local) return
    const revision = ++sequence.current
    setSaveState('saving')
    queue.current = queue.current.then(async () => {
      if (revision !== sequence.current) return
      try {
        await gmailDrafts.save(accountId, value)
        if (revision === sequence.current) setSaveState(hasDraft(value) ? 'saved' : 'idle')
      } catch {
        if (revision === sequence.current) setSaveState('error')
      }
    })
  }

  function attachFiles(list: FileList | null) {
    if (!list?.length) return
    const next = [...files, ...Array.from(list)]
    if (
      next.length > attachmentCount ||
      next.reduce((sum, file) => sum + file.size, 0) > attachmentBytes
    ) {
      setStatus('Attach up to eight files, totaling no more than 8 MB.')
      return
    }
    setStatus('')
    setFiles(next)
  }

  async function includeOriginalFiles() {
    if (!originalAttachments || includedOriginals || sending.current) return
    if (originalAttachments.attachments.length + files.length > attachmentCount) {
      setStatus('Too many files. Add up to eight files.')
      return
    }
    sending.current = true
    setBusy(true)
    busyChange(true)
    try {
      const values = [...files]
      let total = values.reduce((sum, file) => sum + file.size, 0)
      for (const attachment of originalAttachments.attachments) {
        const value = await gmail.attachment(accountId, originalAttachments.emailId, attachment.id)
        const bytes = attachmentData(value)
        total += bytes.byteLength
        if (total > attachmentBytes) throw new Error('Files too large')
        values.push(
          new File([bytes], safeAttachmentName(value.filename || attachment.filename), {
            type: value.contentType || 'application/octet-stream',
          }),
        )
      }
      setFiles(values)
      setIncludedOriginals(true)
      setStatus('')
    } catch {
      setStatus(
        'Could not include the original attachments. The message was not sent. Try adding files individually or use a smaller total.',
      )
    } finally {
      sending.current = false
      setBusy(false)
      busyChange(false)
    }
  }

  async function closeDraft(discard: boolean) {
    if (sending.current) return
    if (
      discard &&
      hasDraft(latest.current) &&
      !window.confirm(
        uncertain
          ? 'Discard this draft? The message may already have been sent.'
          : 'Discard this draft?',
      )
    )
      return
    if (
      !discard &&
      files.length &&
      !window.confirm('Save the text and close? The attached files won’t be saved.')
    )
      return
    sending.current = true
    setBusy(true)
    busyChange(true)
    try {
      await queue.current
      if (local) {
        if (discard && hasDraft(latest.current)) await gmailDrafts.clear(accountId, uncertain)
        else if (!uncertain && !discard) await gmailDrafts.save(accountId, latest.current)
      }
      close()
    } catch {
      setStatus(
        discard
          ? 'Could not discard the draft. It is still open.'
          : 'Could not save the draft. It is still open.',
      )
    } finally {
      sending.current = false
      setBusy(false)
      busyChange(false)
    }
  }
  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!recipients || !identity || (!body.trim() && !files.length) || uncertain) {
      setStatus(
        parsed && 'error' in parsed
          ? parsed.error
          : 'Choose a sender, a valid recipient, and enter a message or add an attachment.',
      )
      return
    }
    setStatus('')
    setConfirm(true)
  }
  async function send() {
    if (
      sending.current ||
      uncertain ||
      !confirm ||
      !recipients ||
      !identity ||
      (!body.trim() && !files.length)
    )
      return
    sending.current = true
    setBusy(true)
    busyChange(true)
    let sendStarted = false
    let staged: NativeAttachmentBytes[] = []
    try {
      for (const file of files) staged.push(await encodeAttachment(file))
      await queue.current
      if (local) {
        await gmailDrafts.save(accountId, latest.current)
      }
      sendStarted = true
      const result = await client.send(
        accountId,
        identity,
        recipients.to,
        subject,
        body,
        gmailMode
          ? {
              cc: recipients.cc,
              bcc: recipients.bcc,
              ...(latest.current.threading ? { threading: latest.current.threading } : {}),
              ...(staged.length ? { attachments: staged } : {}),
            }
          : undefined,
      )
      if (result.status === 'submitted') {
        onSent(sendStatus(result))
      } else {
        // The Gmail backend unlocks a pending draft only after definitive rejection.
        // Verify the stored state instead of assuming that recovery succeeded.
        let canRetry = result.status === 'rejected'
        if (local && canRetry) {
          try {
            const recovery = await gmailDrafts.load(accountId)
            canRetry = recovery !== null && !recovery.submissionPending
          } catch {
            canRetry = false
          }
        }
        setUncertain(!canRetry)
        setStatus(
          result.status === 'rejected' && !canRetry
            ? sendStatus(result) + ' The local draft could not be unlocked.'
            : sendStatus(result),
        )
      }
    } catch {
      if (sendStarted) {
        // A lost IPC response is ambiguous. Never retry automatically.
        setUncertain(true)
        setStatus('No submission response was received. Check Sent before sending again.')
      } else {
        setSaveState('error')
        setStatus(
          files.length && staged.length !== files.length
            ? 'An attached file could not be read. The message was not sent.'
            : 'Could not save the recovery draft. The message was not sent.',
        )
      }
    } finally {
      sending.current = false
      setBusy(false)
      busyChange(false)
      setConfirm(false)
    }
  }
  async function schedule() {
    const sendAt = scheduledTime(sendTime)
    if (
      !scheduleMessage ||
      sending.current ||
      uncertain ||
      !confirm ||
      files.length > 0 ||
      !!draft.threading ||
      !recipients ||
      !identity ||
      !body.trim()
    )
      return
    if (!sendAt) {
      setStatus('Choose a future date and time within the next 30 days.')
      return
    }
    sending.current = true
    setBusy(true)
    busyChange(true)
    try {
      await queue.current
      const queued = await scheduleMessage(
        { accountId, identityId: identity, recipients, subject, body, sendAt },
        local ? latest.current : undefined,
      )
      if (!queued)
        setStatus(
          'Could not schedule this message. Check the time and try again when Scheduled is idle.',
        )
    } catch {
      setStatus('Could not confirm scheduling. Check Scheduled before trying again.')
    } finally {
      sending.current = false
      setBusy(false)
      busyChange(false)
    }
  }
  return (
    <section aria-label="Compose message" className="flex min-w-0 flex-col gap-4 overflow-auto p-5">
      <header className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">
            {seed && !loadedDraft && seed.mode !== 'new'
              ? seed.mode === 'reply'
                ? 'Reply'
                : 'Forward'
              : 'New message'}
          </h2>
          <p className={muted} aria-live="polite">
            {!local
              ? 'Plain text · Not saved as a draft'
              : saveState === 'error'
                ? 'Draft not saved'
                : saveState === 'saving'
                  ? 'Saving draft…'
                  : saveState === 'saved'
                    ? files.length
                      ? 'Text saved · Attached files are not saved'
                      : 'Draft saved on this device'
                    : 'Plain text · Drafts stay on this device'}
          </p>
        </div>
        <div className="flex flex-wrap justify-end gap-1.5">
          {local && (
            <button
              className={button}
              type="button"
              disabled={busy}
              onClick={() => void closeDraft(false)}
            >
              {uncertain ? 'Close' : 'Save & close'}
            </button>
          )}
          <button
            className={button}
            type="button"
            disabled={busy}
            onClick={() => void closeDraft(true)}
          >
            Discard
          </button>
        </div>
      </header>
      <form className="grid gap-3" onSubmit={review}>
        <fieldset
          className={confirm ? 'hidden' : 'grid gap-3'}
          disabled={confirm || busy || uncertain}
        >
          <label className={label}>
            From
            <select
              className={input}
              value={identity}
              onChange={(e) => setIdentity(e.target.value)}
              required
            >
              {identities.length === 0 && <option value="">No sending identity</option>}
              {identities.map((i) => (
                <option key={i.id} value={i.id}>
                  {addresses([i])}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-end gap-2">
            <label className={label + ' min-w-0 flex-1'}>
              To
              <input
                className={input}
                value={recipient}
                onChange={(e) => autosave({ recipient: e.target.value })}
                placeholder="Comma-separated email addresses"
                maxLength={10000}
                required
              />
            </label>
            {gmailMode && !showCopies && (
              <button
                type="button"
                className={button}
                aria-expanded={false}
                onClick={() => setShowCopies(true)}
              >
                Cc/Bcc
              </button>
            )}
          </div>
          {gmailMode && showCopies && (
            <>
              <label className={label}>
                Cc
                <input
                  className={input}
                  maxLength={10000}
                  value={cc}
                  onChange={(e) => autosave({ cc: e.target.value })}
                />
              </label>
              <label className={label}>
                Bcc
                <input
                  className={input}
                  maxLength={10000}
                  value={bcc}
                  onChange={(e) => autosave({ bcc: e.target.value })}
                />
              </label>
            </>
          )}
          <label className={label}>
            Subject
            <input
              className={input}
              value={subject}
              onChange={(e) => autosave({ subject: e.target.value })}
              maxLength={500}
            />
          </label>
          <label className={label}>
            Message
            <textarea
              aria-label="Message"
              className={input + ' min-h-40 resize-y'}
              value={body}
              onChange={(e) => autosave({ body: e.target.value })}
              maxLength={100000}
              required={!files.length}
            />
          </label>
          {gmailMode && (
            <div className="grid gap-2">
              <label className={label + ' cursor-pointer'}>
                <span className="flex items-center gap-2">
                  <Paperclip size={15} aria-hidden /> Attach files
                </span>
                <input
                  className={input + ' text-xs file:mr-2'}
                  type="file"
                  multiple
                  onChange={(e) => {
                    attachFiles(e.target.files)
                    e.target.value = ''
                  }}
                />
              </label>
              {!!files.length && (
                <ul className="grid gap-1">
                  {files.map((file, index) => (
                    <li key={index} className="flex items-center gap-2 text-xs">
                      <span className="min-w-0 flex-1 break-all">
                        {safeAttachmentName(file.name)}
                      </span>
                      <button
                        type="button"
                        className={button + ' text-xs'}
                        aria-label={`Remove ${safeAttachmentName(file.name)}`}
                        onClick={() => setFiles(files.filter((_, i) => i !== index))}
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {originalAttachments && !includedOriginals && (
                <button
                  type="button"
                  className={button + ' justify-self-start text-xs'}
                  disabled={busy}
                  onClick={() => void includeOriginalFiles()}
                >
                  Include original attachments
                </button>
              )}
              <p className="text-xs text-muted">
                Up to 8 MB total. Files are not saved with drafts or supported in scheduled mail.
              </p>
            </div>
          )}
        </fieldset>
        {!confirm && (
          <button
            className={primary + ' justify-self-start'}
            type="submit"
            disabled={!identities.length || busy || uncertain}
          >
            Review send
          </button>
        )}
        {confirm && (
          <div className="rounded-md border border-border-strong bg-sidebar p-3" aria-live="polite">
            <p className="mb-2 font-medium text-sm">Review message</p>
            <dl className="mb-3 grid gap-0.5 break-words text-sm">
              <div>
                <dt className="inline font-medium">To: </dt>
                <dd className="inline">{addresses(recipients?.to)}</dd>
              </div>
              {!!recipients?.cc.length && (
                <div>
                  <dt className="inline font-medium">Cc: </dt>
                  <dd className="inline">{addresses(recipients.cc)}</dd>
                </div>
              )}
              {!!recipients?.bcc.length && (
                <div>
                  <dt className="inline font-medium">Bcc (hidden): </dt>
                  <dd className="inline">{addresses(recipients.bcc)}</dd>
                </div>
              )}
            </dl>
            <div className="mb-3 border-t border-border-strong pt-2">
              <p className="break-words text-sm font-medium">{subject || '(No subject)'}</p>
              <p className="mt-1 max-h-36 overflow-auto whitespace-pre-wrap break-words text-sm text-muted">
                {body}
              </p>
            </div>
            {!!files.length && (
              <p className="mb-3 break-words text-xs text-muted">
                Attachments: {files.map((file) => safeAttachmentName(file.name)).join(', ')}
              </p>
            )}
            {showSchedule && (
              <div className="mb-3 grid gap-2 border-t border-border-strong pt-3">
                <label className={label}>
                  Send date and time ({localZone})
                  <input
                    className={input}
                    type="datetime-local"
                    value={sendTime}
                    onChange={(event) => setSendTime(event.target.value)}
                    disabled={busy}
                  />
                </label>
                {checkedTime && (
                  <p className={muted}>
                    Send on{' '}
                    {new Date(checkedTime).toLocaleString([], {
                      dateStyle: 'medium',
                      timeStyle: 'long',
                    })}
                    .
                  </p>
                )}
                <p className="text-xs text-muted">
                  The queue stays saved on this device. If Inlark is closed or disconnected at the
                  scheduled time, it sends after you reopen it and reconnect Gmail. Unconfirmed
                  sends are checked in Sent, never retried automatically.
                </p>
                <button
                  type="button"
                  className={primary + ' justify-self-start'}
                  disabled={busy || !checkedTime}
                  onClick={() => void schedule()}
                >
                  Confirm schedule
                </button>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {!showSchedule && (
                <button
                  className={primary}
                  type="button"
                  disabled={busy}
                  onClick={() => void send()}
                >
                  {busy ? 'Submitting…' : 'Send message'}
                </button>
              )}
              {scheduleMessage && !files.length && !draft.threading && (
                <button
                  className={button}
                  type="button"
                  aria-expanded={showSchedule}
                  disabled={busy}
                  onClick={() => {
                    setShowSchedule((open) => !open)
                    setStatus('')
                  }}
                >
                  <Calendar size={15} className="mr-1 inline-block" aria-hidden />{' '}
                  {showSchedule ? 'Back to send now' : 'Schedule send'}
                </button>
              )}
              <button
                className={button}
                type="button"
                disabled={busy}
                onClick={() => {
                  setConfirm(false)
                  setShowSchedule(false)
                }}
              >
                Keep editing
              </button>
            </div>
          </div>
        )}
        {status && (
          <p role="alert" className={muted}>
            {status}
          </p>
        )}
      </form>
    </section>
  )
}

const outboxLabels: Record<OutboxState, string> = {
  queued: 'Scheduled',
  sending: 'Submitting',
  submitted: 'Accepted by Gmail',
  rejected: 'Rejected by Gmail',
  uncertain: 'Unconfirmed · check Sent before trying again',
  cancelled: 'Cancelled · not sent',
}

function ScheduledOutbox({
  entries,
  cancel,
  remove,
  reconcile,
  busy,
  ready,
  error,
  close,
}: {
  entries: ScheduledEntry[]
  cancel: (id: string) => void
  remove: (id: string) => void
  reconcile: (id: string) => void
  busy: boolean
  ready: boolean
  error: string
  close: () => void
}) {
  return (
    <section
      aria-label="Scheduled mail"
      className="col-span-full flex min-h-0 flex-col overflow-auto p-4"
    >
      <header className="mb-4 flex items-start justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">Scheduled</h2>
          <p className={muted + ' mt-1'}>
            Saved on this device. Overdue messages send after Gmail reconnects.
          </p>
        </div>
        <button type="button" aria-label="Close Scheduled" className={button} onClick={close}>
          <X size={15} aria-hidden />
        </button>
      </header>
      {error && (
        <p role="alert" className="mb-3 text-sm text-muted">
          {error}
        </p>
      )}
      {!ready && !error && (
        <p role="status" className={muted}>
          Loading saved schedule…
        </p>
      )}
      {ready && !entries.length && !error && (
        <p className={muted}>
          No scheduled messages. Choose Schedule send when reviewing a new message.
        </p>
      )}
      <ul className="grid gap-2">
        {[...entries]
          .sort((a, b) => a.sendAt - b.sendAt || a.id.localeCompare(b.id))
          .map((entry) => (
            <li key={entry.id} className="rounded-md border border-border-strong px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="break-words text-sm font-semibold">
                    {entry.subject || '(No subject)'}
                  </p>
                  <p className="text-xs text-muted">
                    {new Date(entry.sendAt).toLocaleString()} ·{' '}
                    {entry.confirmedInSent ? 'Confirmed in Gmail Sent' : outboxLabels[entry.state]}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {canCheckSent(entry) && (
                    <button
                      className={button}
                      type="button"
                      disabled={busy}
                      onClick={() => reconcile(entry.id)}
                    >
                      Check Gmail Sent
                    </button>
                  )}
                  {entry.state === 'queued' ? (
                    <button
                      className={button}
                      type="button"
                      disabled={busy}
                      onClick={() => cancel(entry.id)}
                    >
                      Cancel send
                    </button>
                  ) : (
                    entry.state !== 'sending' && (
                      <button
                        className={button}
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          if (
                            entry.state !== 'uncertain' ||
                            window.confirm(
                              'Remove this unconfirmed message from Scheduled? Check Gmail Sent before sending it again.',
                            )
                          )
                            remove(entry.id)
                        }}
                      >
                        Remove
                      </button>
                    )
                  )}
                </div>
              </div>
              {entry.state !== 'submitted' && (
                <details className="mt-2 break-words text-xs text-muted">
                  <summary className="cursor-pointer">Message details</summary>
                  <p className="mt-2">To: {addresses(entry.recipients.to)}</p>
                  {!!entry.recipients.cc.length && <p>Cc: {addresses(entry.recipients.cc)}</p>}
                  {!!entry.recipients.bcc.length && <p>Bcc: {addresses(entry.recipients.bcc)}</p>}
                  <p className="mt-2 whitespace-pre-wrap">{entry.body}</p>
                </details>
              )}
            </li>
          ))}
      </ul>
    </section>
  )
}

function UnsubscribeButton({
  accountId,
  emailId,
  host,
}: {
  accountId: string
  emailId: string
  host: string
}) {
  const [state, setState] = useState<'idle' | 'pending' | 'accepted' | 'error'>('idle')
  const pending = useRef(false)
  async function request() {
    if (pending.current || state === 'accepted') return
    pending.current = true
    setState('pending')
    try {
      await gmail.unsubscribe(accountId, emailId, host)
      setState('accepted')
    } catch {
      setState('error')
    } finally {
      pending.current = false
    }
  }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-border-strong px-2.5 py-2">
      <span className="min-w-0 flex-1 break-all text-xs text-muted">Mailing list · {host}</span>
      <button
        type="button"
        className={button + ' text-xs'}
        disabled={state === 'pending' || state === 'accepted'}
        onClick={() => void request()}
      >
        {state === 'pending'
          ? 'Unsubscribing…'
          : state === 'accepted'
            ? 'Request accepted'
            : 'Unsubscribe'}
      </button>
      {state === 'error' && (
        <p role="alert" className="basis-full text-xs text-muted">
          The mailing list did not confirm the request. Nothing was opened in your browser.
        </p>
      )}
      {state === 'accepted' && (
        <p role="status" className="basis-full text-xs text-muted">
          The mailing list accepted your unsubscribe request.
        </p>
      )}
    </div>
  )
}

function ThreadMessage({
  message,
  sent,
  children,
  onRespond,
  allowReply = true,
}: {
  message: NativeMessage
  sent?: boolean
  children: ReactNode
  onRespond?: (mode: ResponseMode) => void
  allowReply?: boolean
}) {
  const action =
    'grid size-7 place-items-center rounded-md text-muted hover:bg-hover hover:text-foreground focus-visible:outline-2'
  return (
    <section className="min-w-0 border-t border-border pt-3 pb-5" aria-label="Conversation message">
      <header className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0 pt-1 text-xs">
          <span className="break-words font-semibold text-foreground">
            {addresses(message.from)}
          </span>
          {sent && (
            <span className="ml-2 rounded bg-raised px-1.5 py-0.5 text-[10px] text-muted">
              Sent
            </span>
          )}
          <span className="ml-2 inline-block text-[11px] text-muted">
            {when(message.receivedAt)}
          </span>
        </div>
        {onRespond && (
          <div role="group" aria-label="Message response actions" className="flex shrink-0 gap-0.5">
            {allowReply && (
              <button
                type="button"
                className={action}
                aria-label="Reply"
                title="Reply"
                onClick={() => onRespond('reply')}
              >
                <Reply size={15} aria-hidden />
              </button>
            )}
            <button
              type="button"
              className={action}
              aria-label="Forward"
              title="Forward"
              onClick={() => onRespond('forward')}
            >
              <MailForward size={15} aria-hidden />
            </button>
          </div>
        )}
      </header>
      {children}
    </section>
  )
}

function ConversationMessage({
  item,
  accountId,
  refresh,
  onRespond,
}: {
  item: NativeMessage
  accountId: string
  refresh: number
  onRespond?: (mode: ResponseMode, body: NativeBody) => void
}) {
  const body = useRemote<NativeBody>(JSON.stringify([accountId, item.id, refresh]), () =>
    gmail.message(accountId, item.id),
  )
  const loadedBody = body.value
  return (
    <ThreadMessage
      message={item}
      sent={item.sent}
      allowReply={!item.sent}
      onRespond={onRespond && loadedBody ? (mode) => onRespond(mode, loadedBody) : undefined}
    >
      <div className="mt-2 grid gap-2.5">
        {item.to?.length ? (
          <p className="break-words text-xs text-muted">To: {addresses(item.to)}</p>
        ) : null}
        {loadedBody ? (
          <>
            <NativeMailBody
              key={item.id}
              html={loadedBody.htmlBody}
              text={messageText(loadedBody)}
            />
            {!!loadedBody.attachments?.length && (
              <ul className="grid gap-1.5" aria-label="Attachments">
                {loadedBody.attachments.map((file) => (
                  <FileDownload key={file.id} accountId={accountId} emailId={item.id} file={file} />
                ))}
              </ul>
            )}
          </>
        ) : (
          <p className={muted} role={body.error ? 'status' : undefined}>
            {body.error ? 'Could not load this message. Try Refresh.' : 'Loading message…'}
          </p>
        )}
      </div>
    </ThreadMessage>
  )
}

function LoadThreadMessages({
  direction,
  count,
  onClick,
}: {
  direction: 'earlier' | 'later'
  count: number
  onClick: () => void
}) {
  const Arrow = direction === 'earlier' ? ChevronUp : ChevronDown
  const batch = Math.min(count, conversationPageSize)
  return (
    <div className="flex items-center justify-between gap-2 border-t border-border py-2">
      <button
        type="button"
        className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-muted hover:bg-hover hover:text-foreground focus-visible:outline-2"
        onClick={onClick}
      >
        <Arrow size={14} aria-hidden />
        Show {batch} {direction} {batch === 1 ? 'message' : 'messages'}
      </button>
      <span className="text-[11px] text-muted">{count} more</span>
    </div>
  )
}

function Mail({
  client,
  session,
  leave,
  provider,
  calendarOpen,
  openCalendar,
}: {
  client: NativeJmap
  session: NativeSession
  leave: () => void
  provider: Provider
  calendarOpen: boolean
  openCalendar: () => void
}) {
  const [accountId, setAccountId] = useState(
    session.accounts.find((a) => a.id === session.primaryAccountId)?.id ??
      session.accounts[0]?.id ??
      '',
  )
  const [folder, setFolder] = useState('')
  const [page, setPage] = useState(0)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchInput, setSearchInput] = useState('')
  const [searchFiltersOpen, setSearchFiltersOpen] = useState(false)
  const [searchFilters, setSearchFilters] = useState(emptyGmailFilters)
  const [searchError, setSearchError] = useState('')
  const searchReturn = useRef<{ id: string; scroll: number } | null>(null)
  const searchField = useRef<HTMLInputElement>(null)
  const messageList = useRef<HTMLDivElement>(null)
  const [search, setSearch] = useState('')
  const [inboxMode, setInboxMode] = useState<SmartMode>('classic')
  const [rules, setRules] = useState<ReadonlyMap<string, SenderRule>>(() => new Map())
  const [selected, setSelected] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [compose, setCompose] = useState(false)
  const [composeSeed, setComposeSeed] = useState<ComposeSeed>()
  const [mailActionBusy, setMailActionBusy] = useState(false)
  const mailActionLock = useRef(false)
  const [composeEpoch, setComposeEpoch] = useState(0)
  const [sendBusy, setSendBusy] = useState(false)
  const [notice, setNotice] = useState('')
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 9000)
    return () => window.clearTimeout(timer)
  }, [notice])
  const [disconnecting, setDisconnecting] = useState(false)
  const disconnectingNow = useRef(false)
  const [showOutbox, setShowOutbox] = useState(false)
  const [showFollowUps, setShowFollowUps] = useState(false)
  const [showCleanup, setShowCleanup] = useState(false)
  const [showProjects, setShowProjects] = useState(false)
  const [activeProject, setActiveProject] = useState('')
  const [projectRevision, setProjectRevision] = useState(0)
  const [showContacts, setShowContacts] = useState(false)
  const [showDrafts, setShowDrafts] = useState(false)
  const [draftRevision, setDraftRevision] = useState(0)
  const [draftSupportRevision, setDraftSupportRevision] = useState(0)
  const [editingFollowUp, setEditingFollowUp] = useState('')
  const [activeFollowUp, setActiveFollowUp] = useState('')
  const [followUps, setFollowUps] = useState<FollowUp[]>([])
  const [followUpNow, setFollowUpNow] = useState(Date.now)
  const [followUpBusy, setFollowUpBusy] = useState(false)
  const [followUpNote, setFollowUpNote] = useState('')
  const followLock = useRef(false)
  const checkedFollowUps = useRef(new Set<string>())
  const checkAfter = useRef(0)
  const [scheduleEntries, setScheduleEntries] = useState<ScheduledEntry[]>([])
  const scheduled = useRef<ScheduledEntry[]>([])
  const scheduleLock = useRef(false)
  const [scheduleBusy, setScheduleBusy] = useState(false)
  const [scheduleError, setScheduleError] = useState('')
  const [scheduleReady, setScheduleReady] = useState(false)
  const nextSentCheck = useRef(0)
  const sentChecked = useRef(new Set<string>())
  const queuedCount = scheduleEntries.filter((entry) => entry.state === 'queued').length
  const account = session.accounts.find((a) => a.id === accountId)
  const folderResult = useRemote<NativeFolder[]>(JSON.stringify([accountId, refresh]), async () =>
    (await client.mailboxes(accountId)).mailboxes.sort(
      (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
    ),
  )
  const folders = folderResult.value ?? []
  const folderId = chooseFolder(folders, folder)
  const gmailScope = gmailSearchFolder(folders, folderId)
  const gmailSearching = provider === 'gmail' && !!search
  const queryFolder = gmailSearching ? gmailScope.id : folderId
  const list = useRemote<NativeList>(
    queryFolder ? JSON.stringify([accountId, queryFolder, page, refresh, search]) : '',
    () => client.query(accountId, queryFolder, page * pageSize, pageSize, search || undefined),
  )
  const message = useRemote<NativeBody>(
    selected ? JSON.stringify([accountId, selected, refresh]) : '',
    () => client.message(accountId, selected),
  )
  const activeFolder = folders.find((f) => f.id === folderId)
  const gmailDraftFolder =
    provider === 'gmail' ? folders.find((f) => f.role === 'drafts') : undefined
  const conversationEnabled =
    provider === 'gmail' &&
    !!selected &&
    (showProjects ||
      !['drafts', 'junk', 'trash'].includes(folders.find((f) => f.id === queryFolder)?.role ?? ''))
  const conversation = useRemote<NativeConversation>(
    conversationEnabled ? JSON.stringify([accountId, selected, refresh]) : '',
    () => gmail.conversation(accountId, selected),
  )
  const timeline = conversationTimeline(conversation.value?.messages ?? [], message.value)
  const threadKey = JSON.stringify([accountId, selected])
  const [threadExpansion, setThreadExpansion] = useState({
    threadKey: '',
    before: 0,
    after: 0,
  })
  const thread = visibleConversation(
    timeline,
    threadExpansion.threadKey === threadKey ? threadExpansion : undefined,
  )

  function loadThreadMessages(side: 'before' | 'after') {
    setThreadExpansion((current) => {
      const next = current.threadKey === threadKey ? current : { threadKey, before: 0, after: 0 }
      return { ...next, [side]: next[side] + conversationPageSize }
    })
  }

  const identities = useRemote<NativeIdentity[]>(
    account?.isReadOnly === false && compose ? accountId : '',
    () => client.identities(accountId),
  )
  const draftSupport = useRemote<boolean>(
    provider === 'gmail' ? JSON.stringify([accountId, draftSupportRevision]) : '',
    gmailDrafts.supported,
  )
  const draftResult = useRemote<GmailDraft | null>(
    draftSupport.value === true && (compose || !account?.isReadOnly)
      ? compose
        ? JSON.stringify([accountId, 'edit', composeEpoch])
        : JSON.stringify([accountId, 'summary', draftRevision, refresh])
      : '',
    () => gmailDrafts.load(accountId),
  )
  const cleanupEnabled =
    provider === 'gmail' && draftSupport.value === true && account?.isReadOnly === false
  const cleanup = useSenderCleanup(
    accountId,
    cleanupEnabled,
    !disconnecting && !compose && !selected,
  )
  const cleanedVersion = useRef(0)
  useEffect(() => {
    if (cleanup.revision !== cleanedVersion.current) {
      cleanedVersion.current = cleanup.revision
      setRefresh((value) => value + 1)
    }
  }, [cleanup.revision])

  const draftReady =
    provider !== 'gmail' || draftSupport.value === false || draftResult.value !== undefined
  const title = search
    ? 'Search results'
    : gmailDraftFolder?.id === folderId
      ? 'Gmail drafts'
      : (activeFolder?.name ?? 'Mailbox')
  const canArchive = !showProjects && queryFolder === folderId && activeFolder?.role === 'inbox'
  const canUseSmart = provider === 'gmail' && activeFolder?.role === 'inbox' && !search
  const smartMode = canUseSmart ? inboxMode : 'classic'
  const entries = list.value?.emails ?? []
  const due = dueFollowUps(followUps, followUpNow)
  const dueInInbox = provider === 'gmail' && activeFolder?.role === 'inbox' && !search ? due : []
  const regularEntries = followUpMessageFilter(entries, dueInInbox)
  const inboxGroups = smartMode === 'classic' ? messageGroups(regularEntries) : []
  const smart = smartMode !== 'classic' ? smartGroups(regularEntries, smartMode, rules) : []
  const reminder = followUps.find((item) => item.id === activeFollowUp || item.emailId === selected)
  const selectedItem = entries.find((item) => item.id === selected)
  const sender = selectedItem ? smartSender(selectedItem) : ''
  const rule = rules.get(sender)
  const readerOpen = compose || !!selected

  useLayoutEffect(() => {
    if (readerOpen || !searchReturn.current || !messageList.current) return
    const { id, scroll } = searchReturn.current
    searchReturn.current = null
    const list = messageList.current
    const row = Array.from(list.querySelectorAll<HTMLButtonElement>('[data-mail-row]')).find(
      (button) => button.dataset.mailRow === id,
    )
    row?.focus({ preventScroll: true })
    list.scrollTop = scroll
  }, [readerOpen])

  function changeRule(changes: SenderRule) {
    if (!sender) return
    setRules((current) => {
      const next = new Map(current)
      const merged = { ...current.get(sender), ...changes }
      if (merged.category !== undefined || merged.priority !== undefined) next.set(sender, merged)
      else next.delete(sender)
      return next
    })
  }
  const folderSections: [string, NativeFolder[]][] = [
    [
      'Mailboxes',
      folders
        .filter((folder) => folder.role)
        .sort((a, b) => {
          const standard = [
            'inbox',
            'starred',
            'flagged',
            'sent',
            'drafts',
            'archive',
            'junk',
            'trash',
          ]
          const rank = (role: string | null) => {
            const index = standard.indexOf(role || '')
            return index === -1 ? standard.length : index
          }
          return rank(a.role) - rank(b.role)
        }),
    ],
    ['Labels', folders.filter((folder) => !folder.role)],
  ]
  const canCompose = account?.isReadOnly === false && !compose && !disconnecting
  const codexEmail = useContext(CodexEmailBridge)
  const clearEmailScope = codexEmail?.clearEmailScope
  useLayoutEffect(() => () => clearEmailScope?.(), [accountId, clearEmailScope])
  const readerIdentity = useRef({ accountId, selected, canCompose })
  useLayoutEffect(() => {
    readerIdentity.current = { accountId, selected, canCompose }
    return () => {
      readerIdentity.current = { accountId: '', selected: '', canCompose: false }
    }
  }, [accountId, selected, canCompose])

  useEffect(() => {
    if (searchOpen) searchField.current?.focus()
  }, [searchOpen])
  useEffect(() => {
    if (calendarOpen) return
    const shortcuts = (event: KeyboardEvent) => {
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.repeat ||
        event.defaultPrevented
      )
        return
      if (
        !event.shiftKey &&
        event.key.toLowerCase() === 'k' &&
        folderId &&
        !showOutbox &&
        !showFollowUps &&
        !showCleanup &&
        !showContacts &&
        !showDrafts &&
        !showProjects
      ) {
        event.preventDefault()
        setSearchOpen(true)
        searchField.current?.focus()
      }
      if (event.shiftKey && event.key.toLowerCase() === 'n' && canCompose) {
        event.preventDefault()
        setShowProjects(false)
        setNotice('')
        setComposeSeed(undefined)
        setShowOutbox(false)
        setShowFollowUps(false)
        setShowCleanup(false)
        setShowContacts(false)
        setShowDrafts(false)
        setComposeEpoch((epoch) => epoch + 1)
        setCompose(true)
      }
    }
    window.addEventListener('keydown', shortcuts)
    return () => window.removeEventListener('keydown', shortcuts)
  }, [
    calendarOpen,
    canCompose,
    folderId,
    showOutbox,
    showFollowUps,
    showCleanup,
    showContacts,
    showDrafts,
    showProjects,
  ])

  useEffect(() => {
    if (
      calendarOpen ||
      compose ||
      showOutbox ||
      showFollowUps ||
      showCleanup ||
      showContacts ||
      showDrafts ||
      showProjects
    )
      return
    function navigate(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey
      )
        return
      const key = event.key.toLowerCase()
      if (key !== 'j' && key !== 'k') return
      if (
        event.target instanceof Element &&
        event.target.closest('input, textarea, select, [contenteditable]')
      )
        return
      const rows = Array.from(
        messageList.current?.querySelectorAll<HTMLButtonElement>('[data-mail-row]') ?? [],
      )
      if (!rows.length) return
      const focused = rows.indexOf(document.activeElement as HTMLButtonElement)
      const target =
        focused < 0
          ? key === 'j'
            ? 0
            : rows.length - 1
          : Math.max(0, Math.min(rows.length - 1, focused + (key === 'j' ? 1 : -1)))
      event.preventDefault()
      rows[target].focus()
    }
    window.addEventListener('keydown', navigate)
    return () => window.removeEventListener('keydown', navigate)
  }, [
    calendarOpen,
    compose,
    showOutbox,
    showFollowUps,
    showCleanup,
    showContacts,
    showDrafts,
    showProjects,
  ])

  function updateSchedule(next: ScheduledEntry[]) {
    const previous = scheduled.current
    if (
      next.some(
        (entry) =>
          entry.state === 'submitted' &&
          !previous.some((old) => old.id === entry.id && old.state === 'submitted'),
      )
    ) {
      setRefresh((value) => value + 1)
    }
    scheduled.current = next
    setScheduleEntries(next)
    setScheduleReady(true)
  }

  useEffect(() => {
    if (provider !== 'gmail' || draftSupport.value !== true || !accountId) return
    let stopped = false
    let lastRead = 0
    const sync = async (processDue: boolean) => {
      if (stopped || disconnectingNow.current || scheduleLock.current || sendBusy) return
      scheduleLock.current = true
      try {
        let entries = processDue
          ? await gmailSchedule.tick(accountId)
          : await gmailSchedule.list(accountId)
        if (stopped) return
        lastRead = Date.now()
        updateSchedule(entries)
        setScheduleError('')
        const overdue = entries.some(
          (entry) => entry.state === 'queued' && entry.sendAt <= Date.now(),
        )
        const check = overdue ? undefined : findSentCheck(entries, sentChecked.current)
        if (check && Date.now() >= nextSentCheck.current) {
          sentChecked.current.add(check.id)
          nextSentCheck.current = Date.now() + 15_000
          try {
            entries = await gmailSchedule.reconcile(accountId, check.id)
            if (!stopped) updateSchedule(entries)
          } catch {
            // Sent lookup is best-effort. It must never make a send retryable.
          }
        }
      } catch {
        if (!stopped) setScheduleError('Could not read the saved queue. It has not been cleared.')
      } finally {
        scheduleLock.current = false
      }
    }
    // Reopen from disk and process overdue work on a timer. The native queue owns
    // the clock, ordering, and crash-safe claim before any SMTP call.
    void sync(false)
    const interval = window.setInterval(() => {
      const now = Date.now()
      const due = scheduled.current.some((entry) => entry.state === 'queued' && entry.sendAt <= now)
      if (due || now < lastRead || now - lastRead >= 15_000) void sync(due)
    }, 2000)
    return () => {
      stopped = true
      window.clearInterval(interval)
    }
  }, [provider, accountId, draftSupport.value, sendBusy])

  // UI changes and polling share a lock so an older snapshot cannot overwrite a
  // more recent mutation. The native store also locks across app instances.
  async function scheduleAction(action: () => Promise<ScheduledEntry[]>, checkedId?: string) {
    if (disconnectingNow.current || scheduleLock.current) {
      setNotice('Scheduled mail is updating. Try again in a moment.')
      return
    }
    scheduleLock.current = true
    setScheduleBusy(true)
    try {
      const next = await action()
      updateSchedule(next)
      setScheduleError('')
      if (checkedId) {
        sentChecked.current.add(checkedId)
        setNotice(
          next.some((entry) => entry.id === checkedId && entry.confirmedInSent)
            ? 'Found the message in Gmail Sent.'
            : 'No matching message in Gmail Sent yet. Inlark did not resend it.',
        )
      } else setNotice('')
    } catch {
      setNotice(
        checkedId
          ? 'Could not check Gmail Sent. Inlark did not resend the message.'
          : 'Could not update Scheduled. Check the queue before trying again.',
      )
    } finally {
      setScheduleBusy(false)
      scheduleLock.current = false
    }
  }

  async function addScheduled(value: ScheduledMessage, expectedDraft?: GmailDraft) {
    const now = Date.now()
    if (
      value.accountId !== accountId ||
      value.sendAt < now + 5000 ||
      value.sendAt > now + scheduleHorizon ||
      disconnectingNow.current ||
      scheduleLock.current
    )
      return false
    scheduleLock.current = true
    try {
      const next = await gmailSchedule.add(value)
      updateSchedule(next)
      setScheduleError('')
      setNotice('Message saved in Scheduled.')
      if (expectedDraft) {
        try {
          await gmailDrafts.clear(accountId, false, expectedDraft)
        } catch {
          setNotice(
            'Message saved in Scheduled, but the compose draft was kept. Do not send the same copy twice.',
          )
        }
      }
      setCompose(false)
      setSelected('')
      setShowProjects(false)
      setShowDrafts(false)
      setDraftRevision((value) => value + 1)
      setShowOutbox(true)
      return true
    } finally {
      scheduleLock.current = false
    }
  }

  useEffect(() => {
    if (provider !== 'gmail' || draftSupport.value !== true || !accountId) return
    let stopped = false
    async function sync() {
      if (stopped || disconnectingNow.current || followLock.current) return
      followLock.current = true
      const now = Date.now()
      setFollowUpNow(now)
      try {
        let next = await gmailFollowUp.list(accountId)
        if (stopped) return
        setFollowUps(next)
        const pending = dueFollowUps(next, now).find(
          (entry) => entry.mode === 'waiting_reply' && !checkedFollowUps.current.has(entry.id),
        )
        if (pending && now >= checkAfter.current) {
          checkedFollowUps.current.add(pending.id)
          checkAfter.current = now + 30_000
          try {
            next = await gmailFollowUp.check(accountId, pending.id)
            if (!stopped) setFollowUps(next)
          } catch {
            // Lack of an exact, eligible reply never clears a reminder.
          }
        }
      } catch {
        if (!stopped) setFollowUpNote('Could not load saved reminders. No reminders were cleared.')
      } finally {
        followLock.current = false
      }
    }
    void sync()
    const interval = window.setInterval(() => void sync(), 15_000)
    return () => {
      stopped = true
      window.clearInterval(interval)
    }
  }, [provider, accountId, draftSupport.value])

  async function followAction(
    action: () => Promise<FollowUp[]>,
    outcome: string | ((next: FollowUp[]) => string),
  ) {
    if (followLock.current || disconnectingNow.current) {
      setFollowUpNote('Follow-ups are updating. Try again in a moment.')
      return false
    }
    followLock.current = true
    setFollowUpBusy(true)
    try {
      const next = await action()
      setFollowUps(next)
      setFollowUpNow(Date.now())
      setFollowUpNote('')
      setNotice(typeof outcome === 'string' ? outcome : outcome(next))
      return true
    } catch {
      setFollowUpNote('Could not update this reminder. It may still be saved.')
      setNotice('Could not update this reminder. Check Follow-ups before trying again.')
      return false
    } finally {
      setFollowUpBusy(false)
      followLock.current = false
    }
  }

  function chooseMessage(id: string) {
    if (id && search && !selected) {
      searchReturn.current = { id, scroll: messageList.current?.scrollTop ?? 0 }
    } else if (id && search && searchReturn.current) {
      searchReturn.current.id = id
    }
    setActiveFollowUp('')
    setEditingFollowUp('')
    setThreadExpansion({ threadKey: '', before: 0, after: 0 })
    setSelected(id)
  }
  async function chooseFollowUp(entry: FollowUp) {
    if (disconnectingNow.current || compose) return
    try {
      const id = await gmailFollowUp.resolve(accountId, entry.id)
      if (disconnectingNow.current) return
      setShowProjects(false)
      setActiveFollowUp(entry.id)
      setEditingFollowUp('')
      setSelected(id)
      setShowFollowUps(false)
      setShowCleanup(false)
      setShowContacts(false)
      setShowDrafts(false)
      setShowOutbox(false)
    } catch {
      setNotice(
        'Could not find the original message for that reminder. The reminder is still saved.',
      )
    }
  }
  const closeMessage = () => chooseMessage('')
  const dismissFollowUp = (id: string) =>
    void followAction(() => gmailFollowUp.dismiss(accountId, id), 'Follow-up marked done.')
  const checkFollowUp = (id: string) =>
    void followAction(
      () => gmailFollowUp.check(accountId, id),
      (next) =>
        next.some((entry) => entry.id === id)
          ? 'No matching reply found yet. The reminder is still saved.'
          : 'A matching reply was found. The reminder is complete.',
    )
  function saveFollowUp(days: number, mode: FollowUpMode) {
    if (!selected) return
    if (reminder) checkedFollowUps.current.delete(reminder.id)
    void followAction(
      () => gmailFollowUp.add(accountId, selected, days, mode),
      'Reminder saved.',
    ).then((saved) => {
      if (saved) setEditingFollowUp('')
    })
  }

  function applySearch(text: string) {
    searchReturn.current = null
    setSearchError('')
    setSearch(text.trim())
    setPage(0)
    closeMessage()
    if (messageList.current) messageList.current.scrollTop = 0
  }
  function clearSearch() {
    setSearchInput('')
    setSearchFilters(emptyGmailFilters)
    setSearchFiltersOpen(false)
    applySearch('')
  }
  function submitSearch() {
    try {
      applySearch(provider === 'gmail' ? buildGmailSearch(searchInput, searchFilters) : searchInput)
    } catch (error) {
      if (error instanceof Error) setSearchError(error.message)
    }
  }
  function switchFolder(id: string) {
    setShowProjects(false)
    setFolder(id)
    setShowOutbox(false)
    setShowFollowUps(false)
    setShowCleanup(false)
    setShowContacts(false)
    setShowDrafts(false)
    setSearchOpen(false)
    clearSearch()
  }
  function respond(mode: ResponseMode, source = message.value) {
    if (!canCompose || !source || provider !== 'gmail') return
    setNotice('')
    setComposeSeed(responseDraft(mode, source, messageText(source), when(source.receivedAt)))
    setComposeEpoch((epoch) => epoch + 1)
    setCompose(true)
  }

  function askCodexAbout(source: NativeBody) {
    if (!codexEmail?.enabled || !selected) return
    const isCurrent = () =>
      !disconnectingNow.current &&
      readerIdentity.current.accountId === accountId &&
      readerIdentity.current.selected === selected
    codexEmail.askAbout({
      context: makeCodexEmailContext(
        source.subject ?? '',
        addresses(source.from),
        messageText(source),
      ),
      isCurrent,
      openReply:
        provider === 'gmail' &&
        canCompose &&
        !['drafts', 'junk', 'trash'].includes(activeFolder?.role ?? '')
          ? async (body) => {
              function assertCurrent() {
                if (!isCurrent() || !readerIdentity.current.canCompose) {
                  throw new Error('Reopen the original email before using this reply.')
                }
              }
              assertCurrent()
              if (draftSupport.value === undefined)
                throw new Error('Draft storage is unavailable. Try again in a moment.')
              if (draftSupport.value) {
                const saved = await gmailDrafts.load(accountId)
                if (saved)
                  throw new Error(
                    'You already have a saved draft. Finish or discard it before using this reply.',
                  )
              }
              assertCurrent()
              const seed = responseDraft('reply', source, '', when(source.receivedAt))
              if (!seed.draft.recipient) throw new Error('This message has no valid reply address.')
              seed.draft.body = body.trim()
              setNotice('')
              setComposeSeed(seed)
              setComposeEpoch((epoch) => epoch + 1)
              setCompose(true)
            }
          : undefined,
    })
  }

  async function changeMessage(action: 'archive' | 'read') {
    if (
      !selected ||
      provider !== 'gmail' ||
      !message.value ||
      disconnectingNow.current ||
      mailActionLock.current
    )
      return
    if (action === 'archive' && (!canArchive || !selectedItem)) return
    const id = selected
    const read = !message.value.keywords?.$seen
    mailActionLock.current = true
    setMailActionBusy(true)
    try {
      if (action === 'archive') {
        await gmail.archive(accountId, id)
        setSelected((current) => (current === id ? '' : current))
        setNotice('Message archived. You can find it in All Mail.')
      } else {
        await gmail.setRead(accountId, id, read)
        setNotice(read ? 'Marked as read.' : 'Marked as unread.')
      }
      setRefresh((value) => value + 1)
    } catch {
      setNotice('Gmail did not confirm the change. Refresh the folder before trying again.')
    } finally {
      mailActionLock.current = false
      setMailActionBusy(false)
    }
  }
  async function disconnect() {
    if (disconnectingNow.current || sendBusy || compose || mailActionLock.current) return
    if (scheduleLock.current) {
      setNotice('Scheduled mail is updating. Try Disconnect again in a moment.')
      return
    }
    disconnectingNow.current = true
    setDisconnecting(true)
    try {
      await client.disconnect()
      leave()
    } catch {
      setNotice('Could not confirm disconnection. Close this window to end the session.')
      disconnectingNow.current = false
      setDisconnecting(false)
    }
  }

  const draftsActive =
    showDrafts ||
    (activeFolder?.role === 'drafts' &&
      !showOutbox &&
      !showFollowUps &&
      !showContacts &&
      !showCleanup &&
      !showProjects)
  const draftShortcut = provider === 'gmail' && (
    <button
      type="button"
      aria-label="Drafts"
      aria-current={draftsActive ? 'page' : undefined}
      disabled={compose || disconnecting}
      className={`flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-[12px] hover:bg-hover focus-visible:outline-2 disabled:opacity-40 ${draftsActive ? 'bg-selected font-semibold text-strong' : 'text-muted'}`}
      onClick={() => {
        closeMessage()
        setShowOutbox(false)
        setShowFollowUps(false)
        setShowCleanup(false)
        setShowContacts(false)
        setShowProjects(false)
        setShowDrafts(true)
        setDraftRevision((value) => value + 1)
      }}
    >
      <FileText size={16} strokeWidth={1.65} className="shrink-0" aria-hidden /> Drafts
      {!compose && draftResult.value && (
        <span
          className="ml-auto rounded-full bg-raised px-1.5 text-[11px]"
          title="1 draft on this device"
        >
          1
        </span>
      )}
    </button>
  )

  return (
    <main className="relative flex h-full min-h-0 flex-col bg-sidebar">
      {notice && (
        <div className="absolute right-4 bottom-10 z-30 flex max-w-sm items-center gap-2 rounded-lg border border-border-strong bg-raised px-3 py-2 text-xs shadow-lg">
          <p role="status">{notice}</p>
          <button
            type="button"
            aria-label="Dismiss status"
            className="shrink-0 rounded p-1 text-muted hover:bg-hover focus-visible:outline-2"
            onClick={() => setNotice('')}
          >
            <X size={13} aria-hidden />
          </button>
        </div>
      )}
      <div className="grid min-h-0 flex-1 grid-cols-[clamp(150px,15.3vw,218px)_minmax(0,1fr)] gap-1 pr-1.5 py-1.5">
        <aside
          aria-label="Mail accounts and folders"
          className="flex min-w-0 flex-col overflow-auto px-2.5"
        >
          <div className="mb-2 flex h-11 items-center gap-1.5 px-1">
            <img src={appIcon} alt="" className="size-5 shrink-0 light:brightness-0" />
            <h1 className="mr-auto min-w-0">
              <Wordmark className="h-3.5 w-auto text-strong" />
              <span className="sr-only">inlark</span>
            </h1>
            <button
              className="rounded-md p-1.5 text-muted hover:bg-hover focus-visible:outline-2"
              type="button"
              aria-label="Compose"
              title="Compose · Ctrl/⌘ + Shift + N"
              onClick={() => {
                setShowProjects(false)
                setNotice('')
                setComposeSeed(undefined)
                setShowOutbox(false)
                setShowFollowUps(false)
                setShowCleanup(false)
                setShowContacts(false)
                setShowDrafts(false)
                setComposeEpoch((epoch) => epoch + 1)
                setCompose(true)
              }}
              disabled={!canCompose}
            >
              <SquarePen size={17} aria-hidden />
            </button>
          </div>
          <nav className="grid gap-0.5" aria-label="Folders">
            {folderSections.map(([heading, items]) => {
              if (!items.length && !(heading === 'Mailboxes' && draftShortcut)) return null
              return (
                <div key={heading} className="mb-3 grid gap-0.5">
                  {heading !== 'Mailboxes' && (
                    <h2 className="mb-1 px-2 text-[10px] font-medium text-faint">{heading}</h2>
                  )}
                  {items
                    .filter((item) => provider !== 'gmail' || item.role !== 'drafts')
                    .map((item) => {
                      const Icon = roleIcons.get(item.role ?? '') ?? Folder
                      const active =
                        !showOutbox &&
                        !showFollowUps &&
                        !showCleanup &&
                        !showContacts &&
                        !showDrafts &&
                        !showProjects &&
                        item.id === folderId
                      return (
                        <button
                          key={item.id}
                          aria-current={active ? 'page' : undefined}
                          type="button"
                          className={
                            'flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-[12px] hover:bg-hover focus-visible:outline-2 ' +
                            (active ? 'bg-selected font-semibold text-strong' : 'text-muted')
                          }
                          onClick={() => switchFolder(item.id)}
                          title={item.name}
                        >
                          <Icon size={16} strokeWidth={1.65} className="shrink-0" aria-hidden />
                          <span className="min-w-0 flex-1 truncate">{item.name}</span>
                          {item.unreadEmails > 0 && (
                            <span
                              className="rounded-full bg-raised px-1.5 text-[11px] tabular-nums"
                              aria-label={`${item.unreadEmails} unread`}
                            >
                              {item.unreadEmails}
                            </span>
                          )}
                        </button>
                      )
                    })}
                  {heading === 'Mailboxes' && draftShortcut}
                </div>
              )
            })}
            {provider === 'gmail' && draftSupport.value === true && (
              <button
                type="button"
                aria-current={showOutbox ? 'page' : undefined}
                disabled={compose || disconnecting}
                className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-hover focus-visible:outline-2 disabled:opacity-40 ${showOutbox ? 'bg-selected font-semibold text-strong' : 'text-foreground'}`}
                onClick={() => {
                  closeMessage()
                  setShowFollowUps(false)
                  setShowCleanup(false)
                  setShowContacts(false)
                  setShowDrafts(false)
                  setShowProjects(false)
                  setShowOutbox(true)
                }}
              >
                <Calendar size={16} className="shrink-0" aria-hidden /> Scheduled
                {!!queuedCount && (
                  <span className="ml-auto rounded-full bg-raised px-1.5 text-[11px]">
                    {queuedCount}
                  </span>
                )}
              </button>
            )}
            {provider === 'gmail' && draftSupport.value === true && (
              <button
                type="button"
                aria-current={showFollowUps ? 'page' : undefined}
                disabled={compose || disconnecting}
                className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-hover focus-visible:outline-2 disabled:opacity-40 ${showFollowUps ? 'bg-selected font-semibold text-strong' : 'text-foreground'}`}
                onClick={() => {
                  closeMessage()
                  setShowOutbox(false)
                  setShowProjects(false)
                  setShowFollowUps(true)
                  setShowCleanup(false)
                  setShowContacts(false)
                  setShowDrafts(false)
                }}
              >
                <Calendar size={16} className="shrink-0" aria-hidden /> Follow-ups
                {due.length > 0 && (
                  <span className="ml-auto rounded-full bg-raised px-1.5 text-[11px]">
                    {due.length}
                  </span>
                )}
              </button>
            )}
            {cleanupEnabled && (
              <button
                type="button"
                aria-current={showCleanup ? 'page' : undefined}
                disabled={compose || disconnecting}
                className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-hover focus-visible:outline-2 disabled:opacity-40 ${showCleanup ? 'bg-selected font-semibold text-strong' : 'text-foreground'}`}
                onClick={() => {
                  closeMessage()
                  setShowOutbox(false)
                  setShowFollowUps(false)
                  setShowContacts(false)
                  setShowDrafts(false)
                  setShowProjects(false)
                  setShowCleanup(true)
                }}
              >
                <Trash2 size={16} className="shrink-0" aria-hidden /> Sender cleanup
              </button>
            )}
            {provider === 'gmail' && (
              <button
                type="button"
                aria-current={showProjects ? 'page' : undefined}
                disabled={compose || disconnecting}
                className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-hover focus-visible:outline-2 disabled:opacity-40 ${showProjects ? 'bg-selected font-semibold text-strong' : 'text-foreground'}`}
                onClick={() => {
                  setShowOutbox(false)
                  setShowFollowUps(false)
                  setShowCleanup(false)
                  setShowContacts(false)
                  clearSearch()
                  setSearchOpen(false)
                  setShowDrafts(false)
                  setShowProjects(true)
                }}
              >
                <Folder size={16} className="shrink-0" aria-hidden /> Projects
              </button>
            )}
            <button
              type="button"
              aria-current={showContacts ? 'page' : undefined}
              disabled={compose || disconnecting}
              className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-hover focus-visible:outline-2 disabled:opacity-40 ${showContacts ? 'bg-selected font-semibold text-strong' : 'text-foreground'}`}
              onClick={() => {
                closeMessage()
                setShowOutbox(false)
                setShowFollowUps(false)
                setShowCleanup(false)
                setShowDrafts(false)
                setShowProjects(false)
                setShowContacts(true)
              }}
            >
              <UserRound size={16} className="shrink-0" aria-hidden /> Contacts
            </button>
            <button
              type="button"
              disabled={compose || disconnecting}
              className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-foreground hover:bg-hover focus-visible:outline-2 disabled:opacity-40"
              onClick={() => {
                clearEmailScope?.()
                openCalendar()
              }}
            >
              <Calendar size={16} className="shrink-0" aria-hidden /> Calendar
            </button>
            {!folders.length && (
              <p className={muted}>
                {folderResult.error
                  ? 'Could not load folders. Try Refresh.'
                  : folderResult.value
                    ? 'No folders.'
                    : 'Loading folders…'}
              </p>
            )}
          </nav>
          <div className="mt-4 grid gap-1.5 px-2 pt-1">
            <h2 className="text-[10px] font-medium text-faint">Accounts</h2>
            <div className="flex min-w-0 items-center gap-2 py-1">
              <span
                aria-hidden
                className="size-3.5 shrink-0 rounded-full bg-gradient-to-br from-sky-300 via-indigo-400 to-violet-600 shadow-sm"
              />
              {session.accounts.length > 1 ? (
                <label className="min-w-0 flex-1">
                  <span className="sr-only">Account</span>
                  <select
                    className="w-full truncate bg-sidebar text-xs focus-visible:outline-2"
                    value={accountId}
                    disabled={compose || disconnecting}
                    onChange={(e) => {
                      setRules(new Map())
                      setAccountId(e.target.value)
                      setActiveProject('')
                      switchFolder('')
                    }}
                  >
                    {session.accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <span className="truncate text-xs text-foreground" title={account?.name}>
                  {account?.name || 'Account'}
                </span>
              )}
            </div>
            {account?.isReadOnly && <p className="text-[10px] text-muted">Read-only</p>}
          </div>
          <div className="mt-auto border-t border-border-strong/60 py-2">
            <button
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-muted hover:bg-hover focus-visible:outline-2"
              type="button"
              onClick={() => void disconnect()}
              disabled={sendBusy || disconnecting || compose || scheduleBusy || mailActionBusy}
            >
              <MailMinus size={14} aria-hidden /> {disconnecting ? 'Disconnecting…' : 'Disconnect'}
            </button>
          </div>
        </aside>
        <div
          className={`grid min-h-0 min-w-0 overflow-hidden rounded-lg border border-border-strong bg-background ${readerOpen ? 'grid-cols-[minmax(245px,0.88fr)_minmax(0,1fr)]' : 'grid-cols-1'}`}
        >
          {showDrafts && !compose ? (
            <GmailDraftsPanel
              support={draftSupport.value}
              failed={!!(draftSupport.error || draftResult.error)}
              draft={draftResult.value}
              canCompose={canCompose}
              server={
                gmailDraftFolder ? { open: () => switchFolder(gmailDraftFolder.id) } : undefined
              }
              reopen={() => {
                if (!canCompose) return
                setNotice('')
                setComposeSeed(undefined)
                setComposeEpoch((value) => value + 1)
                setCompose(true)
              }}
              retry={() => {
                if (draftSupport.error) setDraftSupportRevision((value) => value + 1)
                setDraftRevision((value) => value + 1)
              }}
              close={() => setShowDrafts(false)}
            />
          ) : showContacts ? (
            <ContactsDirectory
              gmailAccountId={provider === 'gmail' ? accountId : undefined}
              close={() => setShowContacts(false)}
              compose={
                canCompose
                  ? (recipient) => {
                      setNotice('')
                      setComposeSeed({ mode: 'new', draft: { ...blankGmailDraft(), recipient } })
                      setComposeEpoch((epoch) => epoch + 1)
                      setShowContacts(false)
                      setShowDrafts(false)
                      setShowProjects(false)
                      setCompose(true)
                    }
                  : undefined
              }
            />
          ) : showCleanup ? (
            <SenderCleanupPanel cleanup={cleanup} close={() => setShowCleanup(false)} />
          ) : showFollowUps ? (
            <FollowUpList
              full
              entries={followUps}
              now={followUpNow}
              choose={(entry) => void chooseFollowUp(entry)}
              done={dismissFollowUp}
              check={checkFollowUp}
              busy={followUpBusy}
              note={followUpNote}
              close={() => setShowFollowUps(false)}
            />
          ) : showOutbox ? (
            <ScheduledOutbox
              entries={scheduleEntries}
              cancel={(id) => void scheduleAction(() => gmailSchedule.cancel(accountId, id))}
              remove={(id) => void scheduleAction(() => gmailSchedule.remove(accountId, id))}
              reconcile={(id) =>
                void scheduleAction(() => gmailSchedule.reconcile(accountId, id), id)
              }
              busy={scheduleBusy}
              ready={scheduleReady}
              error={scheduleError}
              close={() => setShowOutbox(false)}
            />
          ) : (
            <>
              {showProjects && (
                <ProjectsPanel
                  key={accountId + '/' + projectRevision}
                  accountId={accountId}
                  activeId={activeProject}
                  onSelect={(id) => {
                    if (id !== activeProject) closeMessage()
                    setActiveProject(id)
                  }}
                  onOpen={chooseMessage}
                />
              )}
              <section
                aria-label={title}
                className={
                  showProjects
                    ? 'hidden'
                    : `flex min-h-0 min-w-0 flex-col ${readerOpen ? 'border-r border-border-strong' : ''}`
                }
              >
                <div className="px-5 pt-4">
                  <div className="flex min-w-0 items-center gap-2 pb-3">
                    <h2 className="truncate text-lg font-semibold">{title}</h2>
                    {list.value?.total != null && (
                      <span className="shrink-0 rounded-full bg-raised px-2 py-0.5 text-[10px] tabular-nums text-muted">
                        {list.value.total.toLocaleString()}
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label="Refresh"
                      title="Refresh"
                      className="ml-auto rounded-md p-1.5 text-muted hover:bg-hover focus-visible:outline-2"
                      onClick={() => setRefresh((n) => n + 1)}
                      disabled={disconnecting}
                    >
                      <RefreshCw size={15} aria-hidden />
                    </button>
                    <button
                      type="button"
                      aria-label={provider === 'gmail' ? 'Show mail search' : 'Show folder search'}
                      title="Search · Ctrl/⌘ + K"
                      aria-expanded={searchOpen}
                      className="rounded-md p-1.5 text-muted hover:bg-hover focus-visible:outline-2"
                      disabled={!folderId}
                      onClick={() => {
                        if (searchOpen && !search) {
                          setSearchOpen(false)
                          clearSearch()
                        } else {
                          setSearchOpen(true)
                          searchField.current?.focus()
                        }
                      }}
                    >
                      <Search size={15} aria-hidden />
                    </button>
                  </div>
                </div>
                {folderId && searchOpen && (
                  <form
                    className="flex flex-wrap gap-1.5 border-b border-border-strong/70 px-3 py-2"
                    onSubmit={(e) => {
                      e.preventDefault()
                      submitSearch()
                    }}
                  >
                    <div className="relative min-w-24 flex-1">
                      <Search
                        size={15}
                        className="pointer-events-none absolute top-2.5 left-2.5 text-muted"
                        aria-hidden
                      />
                      <input
                        ref={searchField}
                        className={input + ' pr-8 pl-8'}
                        type="search"
                        aria-label={provider === 'gmail' ? 'Search mail' : 'Search this folder'}
                        placeholder={
                          provider === 'gmail' && gmailScope.all
                            ? 'Search all mail'
                            : 'Search this folder'
                        }
                        value={searchInput}
                        maxLength={250}
                        onChange={(e) => {
                          setSearchInput(e.target.value)
                          setSearchError('')
                        }}
                      />
                      {!searchInput && (
                        <kbd className="pointer-events-none absolute top-2.5 right-2 text-[10px] text-faint">
                          ⌘K
                        </kbd>
                      )}
                    </div>
                    <button className={button} type="submit">
                      Search
                    </button>
                    {provider === 'gmail' && (
                      <button
                        className={button + ' flex items-center gap-1.5'}
                        aria-expanded={searchFiltersOpen}
                        aria-controls="gmail-search-filters"
                        type="button"
                        onClick={() => setSearchFiltersOpen((open) => !open)}
                      >
                        <SlidersHorizontal size={14} aria-hidden /> Filters
                      </button>
                    )}
                    {search && (
                      <button className={button} type="button" onClick={clearSearch}>
                        <X size={14} aria-hidden /> <span className="sr-only">Clear search</span>
                      </button>
                    )}
                    {provider === 'gmail' && (
                      <p className="w-full text-[11px] text-muted">
                        {gmailScope.all
                          ? 'Inbox, archive, and sent'
                          : 'All Mail unavailable · searching this folder'}
                        {search && <span className="ml-2 break-all text-foreground">{search}</span>}
                      </p>
                    )}
                    {provider === 'gmail' && searchFiltersOpen && (
                      <fieldset
                        id="gmail-search-filters"
                        className="flex w-full flex-wrap items-end gap-2 rounded-md border border-border-strong bg-raised p-2.5"
                      >
                        <legend className="sr-only">Gmail search filters</legend>
                        <label className="grid min-w-36 flex-[2] gap-1 text-xs text-muted">
                          From
                          <input
                            className={input}
                            value={searchFilters.sender}
                            maxLength={254}
                            placeholder="name@example.com"
                            onChange={(event) =>
                              setSearchFilters((value) => ({
                                ...value,
                                sender: event.target.value,
                              }))
                            }
                          />
                        </label>
                        <label className="grid min-w-28 flex-1 gap-1 text-xs text-muted">
                          <span id="gmail-search-date-label">Date range</span>
                          <select
                            aria-labelledby="gmail-search-date-label"
                            className={input}
                            value={searchFilters.age}
                            onChange={(event) => {
                              const age = event.target.value
                              if (age === '' || age === '7d' || age === '30d' || age === '1y') {
                                setSearchFilters((value) => ({ ...value, age }))
                              }
                            }}
                          >
                            <option value="">Any time</option>
                            <option value="7d">Past 7 days</option>
                            <option value="30d">Past 30 days</option>
                            <option value="1y">Past year</option>
                          </select>
                        </label>
                        <label className="flex min-h-8 shrink-0 items-center gap-2 text-xs whitespace-nowrap text-foreground">
                          <input
                            type="checkbox"
                            checked={searchFilters.attachment}
                            onChange={(event) =>
                              setSearchFilters((value) => ({
                                ...value,
                                attachment: event.target.checked,
                              }))
                            }
                          />
                          Has attachments
                        </label>
                      </fieldset>
                    )}
                    {searchError && (
                      <p role="alert" className="w-full text-xs text-red-600 dark:text-red-400">
                        {searchError}
                      </p>
                    )}
                  </form>
                )}
                {canUseSmart && (
                  <div
                    role="group"
                    aria-label="Inbox view"
                    className="flex flex-wrap items-center gap-0.5 border-b border-border-strong/70 px-3"
                  >
                    {inboxModes.map(([mode, name, Icon]) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={inboxMode === mode}
                        className={`inline-flex items-center gap-1.5 border-b-2 px-2.5 py-2.5 text-xs font-medium hover:bg-hover focus-visible:outline-2 ${mode === 'focused' ? 'ml-auto' : ''} ${inboxMode === mode ? 'border-primary text-strong' : 'border-transparent text-muted'}`}
                        onClick={() => setInboxMode(mode)}
                      >
                        {mode === 'focused' && <Icon size={13} aria-hidden />} {name}
                      </button>
                    ))}
                  </div>
                )}
                <div ref={messageList} className="@container min-h-0 flex-1 overflow-auto">
                  {provider === 'gmail' && activeFolder?.role === 'drafts' && !search && (
                    <p className="border-b border-border px-4 py-2 text-xs text-muted">
                      Drafts saved in Gmail · Read-only here
                    </p>
                  )}
                  {dueInInbox.length > 0 && (
                    <FollowUpList
                      entries={dueInInbox}
                      now={followUpNow}
                      choose={(entry) => void chooseFollowUp(entry)}
                      done={dismissFollowUp}
                      busy={followUpBusy}
                    />
                  )}
                  {smart.map(([group, items]) => (
                    <SmartSection
                      key={JSON.stringify([smartMode, accountId, page, group])}
                      group={group}
                      entries={items}
                      defaultOpen={(smartMode === 'focused' ? focusGroups : unreadGroups).has(
                        group,
                      )}
                      selected={selected}
                      choose={chooseMessage}
                    />
                  ))}
                  {inboxGroups.map(([heading, items]) => (
                    <section key={heading} aria-label={heading}>
                      <h3 className="sticky top-0 z-10 border-b border-border/50 bg-background/95 px-5 py-2 text-[11px] font-medium text-muted">
                        {heading}
                      </h3>
                      <ul>
                        {items.map((item) => (
                          <MessageRow
                            key={item.id}
                            item={item}
                            picked={selected === item.id}
                            choose={() => chooseMessage(item.id)}
                          />
                        ))}
                      </ul>
                    </section>
                  ))}
                  {provider === 'gmail' &&
                    activeFolder?.role === 'inbox' &&
                    entries.length > 0 &&
                    entries.every((item) => item.threadSize === undefined) && (
                      <p className="border-b border-border px-4 py-1.5 text-[11px] text-muted">
                        Showing individual messages. Inbox grouping is unavailable.
                      </p>
                    )}
                  {folderId && !list.value?.emails.length && (
                    <p
                      role={search ? (list.error ? 'alert' : 'status') : undefined}
                      className={muted + ' p-3'}
                    >
                      {list.error
                        ? gmailSearching
                          ? (list.errorMessage ?? 'Could not search Gmail. Try Refresh.')
                          : 'Could not load messages. Try Refresh.'
                        : list.value
                          ? search
                            ? 'No matching messages.'
                            : 'No messages on this page.'
                          : search
                            ? 'Searching mail…'
                            : 'Loading messages…'}
                    </p>
                  )}
                </div>
                {folderId && (
                  <footer className="flex flex-wrap items-center justify-end gap-1.5 border-t border-border-strong/75 px-3 py-1.5">
                    <button
                      className="rounded px-1.5 py-0.5 text-[11px] text-muted hover:bg-hover disabled:opacity-40 focus-visible:outline-2"
                      disabled={page === 0}
                      onClick={() => {
                        setPage((n) => Math.max(0, n - 1))
                        searchReturn.current = null
                        if (messageList.current) messageList.current.scrollTop = 0
                        closeMessage()
                      }}
                    >
                      <ChevronLeft size={14} className="inline-block" aria-hidden /> Previous
                    </button>
                    <span
                      className="mr-2 hidden gap-1 text-[10px] text-faint xl:inline-flex"
                      title="J and K navigate; Enter opens a message"
                    >
                      <kbd className="rounded border border-border bg-raised px-1">J</kbd>
                      <kbd className="rounded border border-border bg-raised px-1">K</kbd> Navigate
                    </span>
                    <span className="text-xs text-muted">Page {page + 1}</span>
                    <button
                      className="rounded px-1.5 py-0.5 text-[11px] text-muted hover:bg-hover disabled:opacity-40 focus-visible:outline-2"
                      disabled={
                        !list.value?.emails.length ||
                        (list.value.total != null
                          ? (page + 1) * pageSize >= list.value.total
                          : list.value.emails.length < pageSize)
                      }
                      onClick={() => {
                        setPage((n) => n + 1)
                        searchReturn.current = null
                        if (messageList.current) messageList.current.scrollTop = 0
                        closeMessage()
                      }}
                    >
                      Next <ChevronRight size={14} className="inline-block" aria-hidden />
                    </button>
                  </footer>
                )}
              </section>
              {compose ? (
                identities.value && draftReady ? (
                  <Composer
                    client={client}
                    accountId={accountId}
                    identities={identities.value}
                    gmailMode={provider === 'gmail'}
                    scheduleMessage={
                      provider === 'gmail' && draftSupport.value === true ? addScheduled : undefined
                    }
                    seed={composeSeed}
                    loadedDraft={provider === 'gmail' ? draftResult.value : undefined}
                    close={() => {
                      setCompose(false)
                      setDraftRevision((value) => value + 1)
                    }}
                    busyChange={setSendBusy}
                    onSent={(text) => {
                      setNotice(text)
                      setCompose(false)
                      setDraftRevision((value) => value + 1)
                      setRefresh((n) => n + 1)
                    }}
                  />
                ) : (
                  <section className="p-5">
                    <p className={muted}>
                      {draftSupport.error || draftResult.error
                        ? 'Could not load your local draft. Close and reopen Compose to retry.'
                        : identities.error
                          ? 'No sending identities could be loaded.'
                          : 'Opening composer…'}
                    </p>
                    <button
                      className={button + ' mt-3'}
                      onClick={() => {
                        setCompose(false)
                        setDraftRevision((value) => value + 1)
                      }}
                    >
                      Close compose
                    </button>
                  </section>
                )
              ) : selected ? (
                <article
                  className="min-w-0 overflow-auto bg-surface px-5 py-6 xl:px-8"
                  aria-label="Message reader"
                >
                  <button
                    type="button"
                    aria-label={
                      showProjects
                        ? 'Back to project'
                        : search
                          ? 'Back to search results'
                          : 'Close message'
                    }
                    title={
                      showProjects
                        ? 'Back to project'
                        : search
                          ? 'Back to search results'
                          : 'Close message'
                    }
                    className="float-right ml-2 rounded-md p-1.5 text-muted hover:bg-hover focus-visible:outline-2"
                    onClick={closeMessage}
                  >
                    <X size={16} aria-hidden />
                  </button>
                  {message.value ? (
                    <>
                      <h2 className="mb-4 break-words text-2xl font-semibold tracking-tight">
                        {message.value.subject || '(No subject)'}
                      </h2>
                      {codexEmail?.enabled && (
                        <button
                          type="button"
                          className={button + ' mr-2 mb-2 inline-flex items-center gap-1.5 text-xs'}
                          aria-label="Ask Codex about this email"
                          onClick={() => message.value && askCodexAbout(message.value)}
                        >
                          <Terminal size={14} aria-hidden /> Ask Codex
                        </button>
                      )}
                      {conversationEnabled && !compose && (
                        <ProjectLink
                          key={selected}
                          accountId={accountId}
                          emailId={selected}
                          subject={message.value.subject ?? ''}
                          onLinked={(name) => {
                            setNotice('Conversation linked to ' + name + '.')
                            setProjectRevision((value) => value + 1)
                          }}
                        />
                      )}
                      {conversationEnabled && !conversation.value && (
                        <p className="mb-3 text-xs text-muted" role="status">
                          {conversation.error
                            ? 'Conversation history unavailable. This message is still open.'
                            : 'Loading conversation…'}
                        </p>
                      )}
                      {conversation.value?.truncated && (
                        <p className="mb-3 text-xs text-muted">
                          Showing the latest 100 messages and the selected message.
                        </p>
                      )}
                      <div
                        role="group"
                        className="clear-both min-w-0"
                        aria-label="Conversation messages"
                      >
                        {thread.hiddenBefore > 0 && (
                          <LoadThreadMessages
                            direction="earlier"
                            count={thread.hiddenBefore}
                            onClick={() => loadThreadMessages('before')}
                          />
                        )}
                        {thread.before.map((item) => (
                          <ConversationMessage
                            key={item.id}
                            item={item}
                            accountId={accountId}
                            refresh={refresh}
                            onRespond={canCompose ? respond : undefined}
                          />
                        ))}
                        <ThreadMessage
                          key={selected}
                          message={message.value}
                          sent={timeline.anchorSent}
                          onRespond={provider === 'gmail' && canCompose ? respond : undefined}
                        >
                          <div className="mt-2">
                            <header className="mb-3 grid gap-1.5">
                              {!!message.value.to?.length && (
                                <p className={muted + ' break-words'}>
                                  To: {addresses(message.value.to)}
                                </p>
                              )}
                              {canUseSmart && sender && smartMode !== 'classic' && (
                                <div className="mt-2 grid gap-2 rounded-md border border-border-strong p-2">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <label className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                                      Sender category
                                      <select
                                        className="rounded border border-border-strong bg-surface px-1.5 py-1 text-foreground"
                                        value={rule?.category ?? ''}
                                        onChange={(event) => {
                                          const category = smartCategories.find(
                                            (value) => value === event.target.value,
                                          )
                                          changeRule({ category })
                                        }}
                                      >
                                        <option value="">Automatic</option>
                                        {smartCategories.map((category) => (
                                          <option key={category} value={category}>
                                            {smartSections[category][0]}
                                          </option>
                                        ))}
                                      </select>
                                    </label>
                                    <button
                                      type="button"
                                      className={button + ' text-xs'}
                                      aria-pressed={
                                        rule?.priority ?? selectedItem?.isImportant ?? false
                                      }
                                      onClick={() =>
                                        changeRule({
                                          priority: !(rule?.priority ?? selectedItem?.isImportant),
                                        })
                                      }
                                    >
                                      Priority sender
                                    </button>
                                    {rule && (
                                      <button
                                        type="button"
                                        className="text-xs text-primary hover:underline"
                                        onClick={() =>
                                          changeRule({ category: undefined, priority: undefined })
                                        }
                                      >
                                        Reset sender rules
                                      </button>
                                    )}
                                  </div>
                                  <p className="text-[10px] text-muted">
                                    Applies for this session. Does not change Gmail labels.
                                  </p>
                                </div>
                              )}
                              {provider === 'gmail' && (
                                <div
                                  className="mt-2 flex flex-wrap gap-0.5 border-y border-border-strong/65 py-1"
                                  aria-label="Message actions"
                                >
                                  <button
                                    type="button"
                                    className="rounded px-2 py-1.5 text-xs text-muted hover:bg-hover hover:text-foreground disabled:opacity-45 focus-visible:outline-2"
                                    disabled={mailActionBusy || account?.isReadOnly !== false}
                                    onClick={() => void changeMessage('read')}
                                  >
                                    <MailOpen size={14} className="mr-1 inline-block" aria-hidden />{' '}
                                    {message.value.keywords?.$seen ? 'Mark unread' : 'Mark as read'}
                                  </button>
                                  {draftSupport.value === true && (
                                    <button
                                      type="button"
                                      className="rounded px-2 py-1.5 text-xs text-muted hover:bg-hover hover:text-foreground disabled:opacity-45 focus-visible:outline-2"
                                      aria-expanded={editingFollowUp === selected}
                                      onClick={() =>
                                        setEditingFollowUp((value) =>
                                          value === selected ? '' : selected,
                                        )
                                      }
                                    >
                                      <Calendar
                                        size={14}
                                        className="mr-1 inline-block"
                                        aria-hidden
                                      />{' '}
                                      {reminder ? 'Edit follow-up' : 'Follow up'}
                                    </button>
                                  )}
                                  {canArchive && selectedItem && (
                                    <button
                                      type="button"
                                      className="rounded px-2 py-1.5 text-xs text-muted hover:bg-hover hover:text-foreground disabled:opacity-45 focus-visible:outline-2"
                                      disabled={mailActionBusy || account?.isReadOnly !== false}
                                      onClick={() => void changeMessage('archive')}
                                    >
                                      <Archive
                                        size={14}
                                        className="mr-1 inline-block"
                                        aria-hidden
                                      />{' '}
                                      Archive
                                    </button>
                                  )}
                                </div>
                              )}
                              {reminder && (
                                <p className="mt-1 text-xs text-muted">
                                  {reminder.mode === 'waiting_reply'
                                    ? 'Waiting for reply'
                                    : 'Follow up'}{' '}
                                  · {new Date(reminder.dueAt).toLocaleDateString()}
                                </p>
                              )}
                              {provider === 'gmail' &&
                                draftSupport.value === true &&
                                editingFollowUp === selected && (
                                  <FollowUpEditor
                                    key={selected}
                                    current={reminder}
                                    sentFolder={
                                      activeFolder?.role === 'sent' ||
                                      reminder?.mode === 'waiting_reply'
                                    }
                                    busy={followUpBusy}
                                    save={saveFollowUp}
                                    cancel={() => setEditingFollowUp('')}
                                  />
                                )}
                              {provider === 'gmail' && message.value.unsubscribe?.host && (
                                <UnsubscribeButton
                                  key={selected + ':' + message.value.unsubscribe.host}
                                  accountId={accountId}
                                  emailId={selected}
                                  host={message.value.unsubscribe.host}
                                />
                              )}
                              {provider === 'gmail' && !!message.value.attachments?.length ? (
                                <div className="mt-3">
                                  <h3 className="mb-1 text-xs font-medium">Attachments</h3>
                                  <ul className="grid gap-1.5">
                                    {message.value.attachments.map((file) => (
                                      <FileDownload
                                        key={selected + ':' + file.id}
                                        accountId={accountId}
                                        emailId={selected}
                                        file={file}
                                      />
                                    ))}
                                  </ul>
                                </div>
                              ) : (
                                message.value.hasAttachment && (
                                  <p className={muted}>
                                    No downloadable attachments were available for this message.
                                  </p>
                                )
                              )}
                            </header>
                            <NativeMailBody
                              key={selected}
                              html={message.value.htmlBody}
                              text={messageText(message.value)}
                            />
                          </div>
                        </ThreadMessage>
                        {thread.after.map((item) => (
                          <ConversationMessage
                            key={item.id}
                            item={item}
                            accountId={accountId}
                            refresh={refresh}
                            onRespond={canCompose ? respond : undefined}
                          />
                        ))}
                        {thread.hiddenAfter > 0 && (
                          <LoadThreadMessages
                            direction="later"
                            count={thread.hiddenAfter}
                            onClick={() => loadThreadMessages('after')}
                          />
                        )}
                      </div>
                    </>
                  ) : (
                    <p className={muted}>
                      {message.error
                        ? 'Could not load this message. Try Refresh.'
                        : selected
                          ? 'Loading message…'
                          : 'Choose a message to read.'}
                    </p>
                  )}
                </article>
              ) : null}
            </>
          )}
        </div>
      </div>
    </main>
  )
}

export function JmapWorkspace({ back, client }: { back: () => void; client?: NativeJmap }) {
  const [session, setSession] = useState<NativeSession | null>(null)
  const [offlineContacts, setOfflineContacts] = useState(false)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const calendarOpener = useRef<HTMLElement | null>(null)
  const [provider, setProvider] = useState<Provider>(client ? 'jmap' : 'gmail')
  const active = client ?? (provider === 'gmail' ? gmail : jmap)
  const openCalendar = () => {
    calendarOpener.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    setCalendarOpen(true)
  }
  const closeCalendar = () => {
    setCalendarOpen(false)
    requestAnimationFrame(() => calendarOpener.current?.focus())
  }
  return (
    <div className="h-full min-h-0 flex-1">
      <div className="h-full min-h-0" hidden={calendarOpen} inert={calendarOpen}>
        {session ? (
          <Mail
            client={active}
            session={session}
            provider={provider}
            leave={() => setSession(null)}
            calendarOpen={calendarOpen}
            openCalendar={openCalendar}
          />
        ) : offlineContacts && !client ? (
          <main className="grid h-full min-h-0 bg-background pt-[var(--titlebar-height)]">
            <ContactsDirectory close={() => setOfflineContacts(false)} />
          </main>
        ) : (
          <Connect
            client={active}
            provider={provider}
            setProvider={client ? undefined : setProvider}
            complete={setSession}
            back={back}
            contacts={client ? undefined : () => setOfflineContacts(true)}
            calendar={client ? undefined : openCalendar}
          />
        )}
      </div>
      {calendarOpen && <CalendarWorkspace close={closeCalendar} />}
    </div>
  )
}
