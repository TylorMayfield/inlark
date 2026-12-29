import { ArrowLeft, Calendar, ChevronDown, Paperclip, Trash2, X } from '@inlark/ui/icons'
import { Button, IconButton, Select, Notice } from '@inlark/ui'
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import {
  attachmentBytes,
  attachmentCount,
  encodeAttachment,
  safeAttachmentName,
  type ComposeSeed,
} from '../../mail-actions'
import { scheduledTime } from '../../scheduled-mail'
import { attachmentData } from '../attachment-data'
import type {
  GmailDraft,
  GmailRecipients,
  NativeAddress,
  NativeAttachmentBytes,
  NativeIdentity,
  NativeJmap,
  ScheduledMessage,
  StoredDraft,
} from '../contracts'
import { input, label, muted } from '../controls'
import { addresses } from '../formatting'
import { blankGmailDraft, parseGmailRecipients, parseRecipients, sendStatus } from '../model'
import { useNativeMailServices } from '../runtime'
import { AccountBadge } from '../accounts/AccountBadge'
import { ComposeQuote } from '../../ComposeQuote'
import { quotedBodySuffix, splitQuotedBody } from '../../compose-quote-format'
import { RecipientField } from '../../RecipientField'
import { ReplyAssist } from '../../ReplyAssist'
import { replyEmailContext } from '../../codex-reply'
import { useReplyConversation } from './useReplyConversation'
import { ReplyConversation } from './ReplyConversation'
import { namedRecipients, recipientSuggestions, recipientSummary } from './recipients'
import '../../composer.css'
import './compose.css'

/** How long a sent message can still be called back. */
const undoSendDelay = 5000

/** A message on its way out. Until it goes, it can be called back exactly as it was. */
export type HeldMessage = {
  subject: string
  /** The account it goes out from. */
  from: string
  draftId: string
  saved: boolean
  files: number
  sendNow: () => void
  /** False once the message has started sending. */
  undo: () => boolean
}

const wroteIn = (body: string) => splitQuotedBody(body).message.trim()
const onlyAddresses = (list: { email: string }[]) => list.map(({ email }) => email).join(', ')
const isMac = navigator.platform.startsWith('Mac')

/**
 * Writes a message: on a page of its own, or right under the email it answers. The message lives in
 * one element that moves between the two, so nothing typed is lost when the email goes away.
 */
export function NativeComposer({
  client,
  accountId,
  draftAccount,
  identities,
  close,
  hidden,
  inline,
  slot,
  back,
  people,
  leave,
  onHold,
  onDelivering,
  onReturn,
  onSent,
  busyChange,
  fromChanged,
  draftId: startingDraftId,
  loadedDraft,
  seed,
  gmailMode,
  scheduleMessage,
}: {
  client: NativeJmap
  /** The mailbox on screen, which can be several accounts. */
  accountId: string
  /** The one account the message starts in: its draft is saved there and it sends from there. */
  draftAccount: string
  identities: NativeIdentity[]
  close: () => void
  /** The message is on its way out. It stays mounted, so undo or a failure brings it back whole. */
  hidden: boolean
  /** Belongs under the open email, in `slot` once that is on screen. */
  inline: boolean
  slot: HTMLElement | null
  /** The name of the place closing returns to. */
  back: string
  /** Offered while an address is typed. */
  people: readonly NativeAddress[]
  /** Set while the message is open: saves and closes it, or says it has to stay. */
  leave: RefObject<(() => Promise<boolean>) | null>
  onHold: (message: HeldMessage) => void
  onDelivering: () => void
  /** Puts the composer back on screen, after undo or when the message wasn’t sent. */
  onReturn: () => void
  onSent: (text: string) => void
  busyChange: (busy: boolean) => void
  /** Another account was chosen to write from. */
  fromChanged: (accountId: string) => void
  /** Where the message is saved in its account. */
  draftId: string
  /** What is saved there: null for a new message, missing where drafts aren’t saved. */
  loadedDraft?: GmailDraft | null
  seed?: ComposeSeed
  gmailMode: boolean
  scheduleMessage?: (value: ScheduledMessage, expected?: StoredDraft) => Promise<boolean>
}) {
  const { gmail, drafts: gmailDrafts } = useNativeMailServices()
  const [owner, setOwner] = useState(draftAccount)
  const [draftId, setDraftId] = useState(startingDraftId)
  const [identity, setIdentity] = useState(
    () => identities.find((item) => (item.accountId ?? accountId) === draftAccount)?.id ?? '',
  )
  const [draft, setDraft] = useState<GmailDraft>(() => ({
    ...blankGmailDraft(),
    ...(loadedDraft ?? seed?.draft),
  }))
  const local = loadedDraft !== undefined
  const { recipient, cc, bcc, subject, body } = draft
  const quoteSuffix = useRef(quotedBodySuffix(body))
  const [quote, setQuote] = useState(() => {
    const original = splitQuotedBody(body).quote
    return (
      original && {
        ...original,
        html: seed?.draft.body === body ? (seed.quoteHtml ?? undefined) : undefined,
      }
    )
  })
  const messageBody =
    quoteSuffix.current && body.endsWith(quoteSuffix.current)
      ? body.slice(0, -quoteSuffix.current.length)
      : body
  const [replySource] = useState(() =>
    (seed?.mode === 'reply' || seed?.mode === 'replyAll') &&
    (!loadedDraft || loadedDraft.body === seed.draft.body)
      ? seed.source
      : undefined,
  )
  const replyConversation = useReplyConversation(accountId, draft.replySourceId, replySource)
  const suggestions = useMemo(
    () => recipientSuggestions({ contacts: people, own: identities.map(({ email }) => email) }),
    [people, identities],
  )
  const home = useRef<HTMLDivElement>(null)
  const [host] = useState(() => {
    const element = document.createElement('div')
    element.className = 'compose-host'
    return element
  })
  const placed = !inline || !!slot
  useLayoutEffect(() => {
    const target = (inline && slot) || home.current
    if (target && host.parentElement !== target) target.append(host)
  }, [host, inline, slot])
  const end = useRef<HTMLDivElement>(null)
  /** Recipients and subject of a reply, which are already right most of the time. */
  const [details, setDetails] = useState(() => !recipient.trim())
  const fileInput = useRef<HTMLInputElement>(null)
  const [showCopies, setShowCopies] = useState(!!(cc || bcc))
  const [files, setFiles] = useState<File[]>([])
  const [includedOriginals, setIncludedOriginals] = useState(false)
  const originalAttachments = loadedDraft ? undefined : seed?.original
  const [sendTime, setSendTime] = useState('')
  const [status, setStatus] = useState(
    loadedDraft?.submissionPending
      ? 'The last send may have succeeded. Check Gmail Sent before discarding this draft or sending again.'
      : '',
  )
  /** What to fix before this message can be sent. Editing the message clears it. */
  const [invalid, setInvalid] = useState('')
  /** Choosing when to send, with the message laid out to check. */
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
    setInvalid('')
    if (!local) return
    const revision = ++sequence.current
    setSaveState('saving')
    queue.current = queue.current.then(async () => {
      if (revision !== sequence.current) return
      try {
        await gmailDrafts.save(owner, draftId, value)
        if (revision === sequence.current) setSaveState(hasDraft(value) ? 'saved' : 'idle')
      } catch {
        if (revision === sequence.current) setSaveState('error')
      }
    })
  }

  function attachFiles(list: FileList | null) {
    if (!list?.length) return
    setInvalid('')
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

  /** A reply, or a message to someone, opened and left with nothing written isn’t worth keeping. */
  function nothingWritten() {
    const now = latest.current
    const opened = seed?.draft
    return (
      !!opened &&
      !uncertain &&
      !files.length &&
      !wroteIn(now.body) &&
      (['replySourceId', 'recipient', 'cc', 'bcc', 'subject'] as const).every(
        (part) => now[part] === opened[part],
      )
    )
  }
  /** False when the message stays open. */
  async function closeDraft(discard: boolean): Promise<boolean> {
    if (sending.current) return false
    const empty = nothingWritten()
    if (empty) discard = true
    if (
      discard &&
      !empty &&
      hasDraft(latest.current) &&
      !window.confirm(
        uncertain
          ? 'Discard this draft? The message may already have been sent.'
          : 'Discard this draft?',
      )
    )
      return false
    if (
      !discard &&
      files.length &&
      !window.confirm('Save the text and close? The attached files won’t be saved.')
    )
      return false
    sending.current = true
    setBusy(true)
    busyChange(true)
    try {
      await queue.current
      if (local) {
        const stored = !empty || !!loadedDraft || sequence.current > 0
        if (discard && stored && hasDraft(latest.current))
          await gmailDrafts.clear(owner, draftId, uncertain)
        else if (!uncertain && !discard) await gmailDrafts.save(owner, draftId, latest.current)
      }
      leave.current = null
      close()
      return true
    } catch {
      setStatus(
        discard
          ? 'Could not discard the draft. It is still open.'
          : 'Could not save the draft. It is still open.',
      )
      return false
    } finally {
      sending.current = false
      setBusy(false)
      busyChange(false)
    }
  }
  useLayoutEffect(() => {
    leave.current = hidden ? null : () => closeDraft(!local)
  })
  useEffect(
    () => () => {
      leave.current = null
    },
    [leave],
  )
  const focusMessage = () => {
    const field = document.getElementById('native-compose-message') as HTMLTextAreaElement | null
    field?.focus()
  }
  // Fields can only take focus once their element is on screen, so this waits for its place.
  const focused = useRef(false)
  useEffect(() => {
    if (!placed || hidden || focused.current) return
    focused.current = true
    const start = !recipient.trim() ? 'to' : !subject && !inline ? 'subject' : 'message'
    document.getElementById(`native-compose-${start}`)?.focus({ preventScroll: true })
    if (inline) host.scrollIntoView({ block: 'nearest' })
  }, [placed, hidden, recipient, subject, inline, host])
  // The field grows with its text. While writing at the end, keep the new line above the buttons.
  useLayoutEffect(() => {
    const field = document.activeElement
    if (
      field instanceof HTMLTextAreaElement &&
      field.id === 'native-compose-message' &&
      field.selectionEnd === field.value.length
    )
      end.current?.scrollIntoView({ block: 'nearest' })
  }, [messageBody])
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (
        hidden ||
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        (event.target instanceof Element &&
          event.target.closest('dialog, [role="dialog"], [role="menu"], [role="listbox"]'))
      )
        return
      event.preventDefault()
      event.stopPropagation()
      if (busy) return
      if (confirm) {
        setConfirm(false)
        requestAnimationFrame(focusMessage)
      } else void closeDraft(!local)
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  })

  /** Checks the message, pointing at what to fix. */
  function ready() {
    if (uncertain) return false
    const refuse = (text: string, field: string) => {
      setInvalid(text)
      if (field !== 'native-compose-message') setDetails(true)
      requestAnimationFrame(() => document.getElementById(field)?.focus())
      return false
    }
    if (!recipient.trim()) return refuse('Add a recipient before sending.', 'native-compose-to')
    if (!recipients)
      return refuse(
        parsed && 'error' in parsed ? parsed.error : 'Check the email address you’re sending to.',
        !gmailMode || 'error' in parseGmailRecipients(recipient, '', '')
          ? 'native-compose-to'
          : 'error' in parseGmailRecipients(recipient, cc, '')
            ? 'native-compose-cc'
            : 'native-compose-bcc',
      )
    if (!identity) {
      setInvalid('Choose the address to send this message from.')
      return false
    }
    if (!messageBody.trim() && quote?.mode !== 'forward' && !files.length)
      return refuse('Write a message or attach a file before sending.', 'native-compose-message')
    setInvalid('')
    setStatus('')
    return true
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!confirm && ready()) void send()
  }
  function chooseTime() {
    if (!ready()) return
    setConfirm(true)
    requestAnimationFrame(() => document.getElementById('native-compose-review')?.focus())
  }
  const release = () => {
    sending.current = false
    setBusy(false)
    busyChange(false)
  }
  /** Saves the message, then hands it over to be sent once the time to undo has passed. */
  async function send() {
    if (sending.current || uncertain || !recipients || !identity) return
    sending.current = true
    setBusy(true)
    busyChange(true)
    const staged: NativeAttachmentBytes[] = []
    try {
      // Problems with a file or the saved copy show here, before the message leaves the screen.
      for (const file of files) staged.push(await encodeAttachment(file))
      await queue.current
      if (local) await gmailDrafts.save(owner, draftId, latest.current)
    } catch {
      if (staged.length === files.length) setSaveState('error')
      setStatus(
        staged.length !== files.length
          ? 'An attached file could not be read. The message was not sent.'
          : 'Could not save the recovery draft. The message was not sent.',
      )
      release()
      return
    }
    let waiting = true
    const deliverNow = () => {
      if (!waiting) return
      waiting = false
      clearTimeout(timer)
      onDelivering()
      void deliver(recipients, staged)
    }
    const timer = setTimeout(deliverNow, undoSendDelay)
    onHold({
      subject,
      from: owner,
      draftId,
      saved: local,
      files: files.length,
      sendNow: deliverNow,
      undo: () => {
        if (!waiting) return false
        waiting = false
        clearTimeout(timer)
        release()
        onReturn()
        requestAnimationFrame(focusMessage)
        return true
      },
    })
  }
  async function deliver(to: GmailRecipients, staged: NativeAttachmentBytes[]) {
    try {
      const result = await client.send(
        owner,
        identity,
        to.to,
        subject,
        body,
        gmailMode
          ? {
              cc: to.cc,
              bcc: to.bcc,
              ...(latest.current.threading ? { threading: latest.current.threading } : {}),
              ...(staged.length ? { attachments: staged } : {}),
              ...(local ? { draftId } : {}),
            }
          : undefined,
      )
      if (result.status === 'submitted') {
        release()
        onSent(sendStatus(result))
        return
      }
      // The Gmail backend unlocks a pending draft only after definitive rejection.
      // Verify the stored state instead of assuming that recovery succeeded.
      let canRetry = result.status === 'rejected'
      if (local && canRetry) {
        try {
          const recovery = await gmailDrafts.load(owner, draftId)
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
    } catch {
      // A lost IPC response is ambiguous. Never retry automatically.
      setUncertain(true)
      setStatus('No submission response was received. Check Sent before sending again.')
    }
    release()
    onReturn()
    requestAnimationFrame(focusMessage)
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
        { accountId: owner, identityId: identity, recipients, subject, body, sendAt },
        local ? { id: draftId, draft: latest.current } : undefined,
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
  const mode = seed && !loadedDraft ? seed.mode : draft.threading ? 'reply' : quote?.mode || 'new'
  const replying = mode === 'reply' || mode === 'replyAll'
  const locked = confirm || busy || uncertain
  const kind = {
    new: 'New message',
    reply: 'Reply',
    replyAll: 'Reply all',
    forward: 'Forward',
  }[mode]
  // Senders and recipients of the email being answered have names that a saved address does not.
  const source = replyConversation.original.value ?? replySource
  const known = [
    ...suggestions,
    ...(source?.replyTo ?? []),
    ...(source?.from ?? []),
    ...(source?.to ?? []),
    ...(source?.cc ?? []),
  ]
  const answering = recipientSummary(
    [recipient, cc, bcc].flatMap((line) => namedRecipients(line, known)),
  )
  const saved = !local
    ? 'Not saved as a draft'
    : saveState === 'error'
      ? 'Draft not saved'
      : saveState === 'saving'
        ? 'Saving…'
        : saveState === 'saved'
          ? files.length
            ? 'Text saved · Files aren’t saved'
            : 'Draft saved'
          : null
  const closeName = local && !uncertain ? 'Save and close' : 'Close composer'
  function keys(event: ReactKeyboardEvent<HTMLFormElement>) {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    if (event.metaKey || event.ctrlKey) {
      if (confirm || busy || uncertain) return
      event.preventDefault()
      event.currentTarget.requestSubmit()
      return
    }
    // Enter moves on to the next field. It never sends the message from one of these.
    if (event.defaultPrevented || !(event.target instanceof HTMLElement)) return
    if (!event.target.matches('input, #native-compose-subject')) return
    event.preventDefault()
    if (event.target.id === 'native-compose-subject' || subject) focusMessage()
    else document.getElementById('native-compose-subject')?.focus()
  }
  const recipientField = (
    part: 'to' | 'cc' | 'bcc',
    name: string,
    line: string,
    change: (value: string) => void,
  ) => (
    <RecipientField
      id={`native-compose-${part}`}
      label={name}
      defaultValue={namedRecipients(line, known)}
      suggestions={suggestions}
      disabled={locked}
      placeholder={part === 'to' ? 'Name or email address' : undefined}
      onChange={(list) => {
        // Leaving the field settles what was typed, which is not always an edit.
        const value = onlyAddresses(list)
        if (value !== line) change(value)
      }}
    >
      {part === 'to' && gmailMode && !showCopies && (
        <button
          type="button"
          className="compose-quiet"
          disabled={locked}
          onClick={() => {
            setShowCopies(true)
            requestAnimationFrame(() => document.getElementById('native-compose-cc')?.focus())
          }}
        >
          Cc / Bcc
        </button>
      )}
      {part === 'to' && from}
    </RecipientField>
  )
  /** Chooses the sender. A new message takes its draft along to the other account. */
  async function chooseFrom(id: string) {
    const next = identities.find((item) => item.id === id)?.accountId ?? owner
    if (next === owner) return setIdentity(id)
    if (sending.current) return
    sending.current = true
    setBusy(true)
    busyChange(true)
    try {
      await queue.current
      // A new id, so it can't replace a draft the other account has.
      const nextId = crypto.randomUUID()
      if (local && hasDraft(latest.current)) {
        await gmailDrafts.save(next, nextId, latest.current)
        try {
          await gmailDrafts.clear(owner, draftId, false)
        } catch (cause) {
          // One copy, so the same message can't be sent from both.
          await gmailDrafts.clear(next, nextId, false)
          throw cause
        }
      }
      setDraftId(nextId)
      setOwner(next)
      setIdentity(id)
      setStatus('')
      fromChanged(next)
    } catch {
      setStatus('Could not change the sender. The draft is still in the first account.')
    } finally {
      release()
    }
  }
  // An answer has to come from the account that has the conversation.
  const senders =
    draft.replySourceId || draft.threading
      ? identities.filter((item) => (item.accountId ?? owner) === owner)
      : identities
  const from =
    senders.length > 1 ? (
      <Select
        aria-label="From"
        className="compose-from"
        value={identity}
        disabled={locked}
        options={senders.map(({ id, email }) => ({ value: id, label: `from ${email}` }))}
        onValueChange={(id) => void chooseFrom(id)}
      />
    ) : (
      <span className="compose-from">
        {senders[0] ? `from ${senders[0].email}` : 'No sending address'}
      </span>
    )
  const addressing = (
    <div className="compose-addressing">
      {recipientField('to', 'To', recipient, (value) => autosave({ recipient: value }))}
      {gmailMode && showCopies && (
        <>
          {recipientField('cc', 'Cc', cc, (value) => autosave({ cc: value }))}
          {recipientField('bcc', 'Bcc', bcc, (value) => autosave({ bcc: value }))}
        </>
      )}
      <div className="compose-grow compose-subject-line" data-value={subject}>
        <textarea
          id="native-compose-subject"
          aria-label="Subject"
          rows={1}
          value={subject}
          placeholder="Subject"
          maxLength={500}
          onChange={(event) => autosave({ subject: event.target.value.replace(/[\r\n]+/g, ' ') })}
        />
      </div>
    </div>
  )
  const removeQuote = () => {
    quoteSuffix.current = ''
    setQuote(undefined)
    autosave({ body: messageBody })
  }
  const composer = (
    <section
      aria-label={inline ? `Your reply to ${answering || 'this email'}` : 'Compose message'}
      className={inline ? 'native-composer compose-inline' : 'native-composer compose-page'}
      aria-busy={busy}
      inert={hidden}
      onMouseDown={(event) => {
        // The empty space under a new message is still the message.
        if (event.target !== event.currentTarget || inline || confirm) return
        event.preventDefault()
        focusMessage()
      }}
    >
      <header className="native-compose-heading">
        {inline ? (
          <h2>
            <button
              type="button"
              className="compose-answering"
              aria-expanded={details}
              title="Change who it goes to"
              onClick={() => setDetails((open) => !open)}
            >
              <span>{answering ? `Replying to ${answering}` : 'Add someone to reply to'}</span>
              <AccountBadge accountId={owner} />
              <ChevronDown size={14} aria-hidden />
            </button>
          </h2>
        ) : (
          <>
            <h2 className="sr-only">{kind}</h2>
            <button
              type="button"
              className="compose-back"
              title={closeName}
              disabled={busy}
              onClick={() => void closeDraft(!local)}
            >
              <ArrowLeft size={16} aria-hidden />
              {back}
            </button>
          </>
        )}
        <div className="native-compose-status">
          <span role="status">{saved}</span>
          {inline && (
            <IconButton label={closeName} disabled={busy} onClick={() => void closeDraft(!local)}>
              <X size={15} aria-hidden />
            </IconButton>
          )}
        </div>
      </header>
      <form
        className="native-compose-form"
        // Problems are explained in the composer instead of the browser’s own bubble.
        noValidate
        onSubmit={submit}
        onKeyDown={keys}
      >
        <fieldset className="native-compose-fields" hidden={confirm} disabled={locked}>
          {(!inline || details) && addressing}
          {inline && details && quote && (
            <p className="compose-includes">
              Includes the email above.{' '}
              <button type="button" className="compose-quiet" onClick={removeQuote}>
                Leave it out
              </button>
            </p>
          )}
          <div className="compose-grow compose-text" data-value={messageBody}>
            <textarea
              id="native-compose-message"
              aria-label="Message"
              value={messageBody}
              placeholder={replying ? 'Write your reply' : 'Write your message'}
              onChange={(event) => autosave({ body: event.target.value + quoteSuffix.current })}
              maxLength={Math.max(0, 100000 - quoteSuffix.current.length)}
            />
          </div>
          <div ref={end} className="compose-end" />
          {replying && (
            <ReplyAssist
              context={
                replyConversation.context ??
                replyEmailContext(
                  {
                    subject,
                    from: quote?.header ?? recipient,
                    text: quote?.text ?? '',
                  },
                  [],
                  true,
                )
              }
              contextPending={replyConversation.pending}
              body={messageBody}
              disabled={locked}
              onApply={(text) => {
                autosave({ body: text + quoteSuffix.current })
                requestAnimationFrame(focusMessage)
              }}
            />
          )}
          {gmailMode && (
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              onChange={(event) => {
                attachFiles(event.target.files)
                event.target.value = ''
              }}
            />
          )}
          {!!files.length && (
            <div className="native-compose-files">
              <ul aria-label="Attachments">
                {files.map((file, index) => (
                  <li key={index}>
                    <Paperclip size={14} className="shrink-0 text-muted" aria-hidden />
                    <span className="min-w-0 break-all">{safeAttachmentName(file.name)}</span>
                    <IconButton
                      label={`Remove ${safeAttachmentName(file.name)}`}
                      onClick={() => setFiles(files.filter((_, i) => i !== index))}
                    >
                      <X size={13} aria-hidden />
                    </IconButton>
                  </li>
                ))}
              </ul>
              <p>Up to 8 MB total. Attached files aren’t saved with drafts.</p>
            </div>
          )}
          {gmailMode && originalAttachments && !includedOriginals && (
            <Button
              type="button"
              size="small"
              className="compose-originals"
              disabled={busy}
              onClick={() => void includeOriginalFiles()}
            >
              <Paperclip size={14} aria-hidden /> Include original attachments
            </Button>
          )}
        </fieldset>
        {invalid && !confirm && (
          <Notice tone="warning" role="alert" className="compose-notice">
            {invalid}
          </Notice>
        )}
        {saveState === 'error' && !status && !uncertain && (
          <Notice
            className="compose-notice"
            title="Your draft isn’t being saved."
            action={{ label: 'Try again', run: () => autosave({}), disabled: busy }}
          >
            Keep this message open so you don’t lose it.
          </Notice>
        )}
        {status && <Notice className="compose-notice">{status}</Notice>}
        {!confirm && (
          <div className="compose-actions">
            <Button
              variant="primary"
              type="submit"
              className="compose-send"
              disabled={!senders.length || busy || uncertain}
            >
              Send <span aria-hidden>{isMac ? '⌘↵' : 'Ctrl ↵'}</span>
            </Button>
            {gmailMode && (
              <IconButton
                label="Attach files"
                disabled={locked}
                onClick={() => fileInput.current?.click()}
              >
                <Paperclip size={16} aria-hidden />
              </IconButton>
            )}
            {scheduleMessage && !files.length && !draft.threading && (
              <IconButton
                label="Schedule send"
                disabled={!senders.length || busy || uncertain}
                onClick={chooseTime}
              >
                <Calendar size={16} aria-hidden />
              </IconButton>
            )}
            <IconButton label="Discard draft" disabled={busy} onClick={() => void closeDraft(true)}>
              <Trash2 size={16} aria-hidden />
            </IconButton>
          </div>
        )}
        {!confirm && !inline && quote && (
          <ComposeQuote quote={quote} onRemove={!locked ? removeQuote : undefined}>
            {draft.replySourceId && (
              <ReplyConversation
                accountId={accountId}
                thread={replyConversation}
                fallback={quote}
              />
            )}
          </ComposeQuote>
        )}
        {confirm && (
          <div className="native-compose-review">
            <h3
              id="native-compose-review"
              tabIndex={-1}
              className="mb-4 text-sm font-medium outline-none"
            >
              Schedule send
            </h3>
            <dl className="mb-5 grid gap-1 break-words text-xs text-muted">
              <div>
                <dt className="inline">From: </dt>
                <dd className="inline text-foreground">
                  {addresses(identities.filter((i) => i.id === identity))}
                </dd>
              </div>
              <div>
                <dt className="inline">To: </dt>
                <dd className="inline text-foreground">{addresses(recipients?.to)}</dd>
              </div>
              {!!recipients?.cc.length && (
                <div>
                  <dt className="inline">Cc: </dt>
                  <dd className="inline text-foreground">{addresses(recipients.cc)}</dd>
                </div>
              )}
              {!!recipients?.bcc.length && (
                <div>
                  <dt className="inline">Bcc (hidden): </dt>
                  <dd className="inline text-foreground">{addresses(recipients.bcc)}</dd>
                </div>
              )}
            </dl>
            <div className="mb-5 border-t border-border pt-5">
              <p className="break-words text-sm font-medium">{subject || '(No subject)'}</p>
              <p className="mt-4 whitespace-pre-wrap break-words text-sm leading-relaxed">
                {messageBody}
              </p>
              {quote && <ComposeQuote quote={quote} />}
            </div>
            {!!files.length && (
              <p className="mb-4 break-words text-xs text-muted">
                Attachments: {files.map((file) => safeAttachmentName(file.name)).join(', ')}
              </p>
            )}
            <div className="mb-4 grid gap-3 border-t border-border pt-4">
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
                The queue stays saved on this device. If inlark is closed or disconnected at the
                scheduled time, it sends after you reopen it and reconnect Gmail. Unconfirmed sends
                are checked in Sent.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                type="button"
                disabled={busy || !checkedTime}
                onClick={() => void schedule()}
              >
                Confirm schedule
              </Button>
              <Button
                type="button"
                disabled={busy}
                onClick={() => {
                  setConfirm(false)
                  requestAnimationFrame(() =>
                    document.getElementById('native-compose-message')?.focus(),
                  )
                }}
              >
                Keep editing
              </Button>
            </div>
          </div>
        )}
      </form>
    </section>
  )
  return (
    <div
      ref={home}
      className="compose-home"
      style={hidden || (inline && slot) ? { display: 'none' } : undefined}
    >
      {createPortal(composer, host)}
    </div>
  )
}
