import {
  Calendar,
  Paperclip,
  Reply,
  ReplyAll,
  MailForward,
  PencilEdit,
  Send,
  Trash2,
  X,
} from '@inlark/ui/icons'
import { Button, IconButton, Select, Notice } from '@inlark/ui'
import { useEffect, useRef, useState, type FormEvent } from 'react'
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
  NativeAttachmentBytes,
  NativeIdentity,
  NativeJmap,
  ScheduledMessage,
} from '../contracts'
import { input, label, muted } from '../controls'
import { addresses } from '../formatting'
import { blankGmailDraft, parseGmailRecipients, parseRecipients, sendStatus } from '../model'
import { useNativeMailServices } from '../runtime'
import { ComposeQuote } from '../../ComposeQuote'
import { quotedBodySuffix, splitQuotedBody } from '../../compose-quote-format'
import { ReplyAssist } from '../../ReplyAssist'
import { replyEmailContext } from '../../codex-reply'
import { useReplyConversation } from './useReplyConversation'
import { ReplyConversation } from './ReplyConversation'
import '../../composer.css'

/** How long a sent message can still be called back. */
const undoSendDelay = 5000

/** A message on its way out. Until it goes, it can be called back exactly as it was. */
export type HeldMessage = {
  subject: string
  saved: boolean
  files: number
  sendNow: () => void
  /** False once the message has started sending. */
  undo: () => boolean
}

export function NativeComposer({
  client,
  accountId,
  identities,
  close,
  hidden,
  onHold,
  onDelivering,
  onReturn,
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
  /** The message is on its way out. It stays mounted, so undo or a failure brings it back whole. */
  hidden: boolean
  onHold: (message: HeldMessage) => void
  onDelivering: () => void
  /** Puts the composer back on screen, after undo or when the message wasn’t sent. */
  onReturn: () => void
  onSent: (text: string) => void
  busyChange: (busy: boolean) => void
  loadedDraft?: GmailDraft | null
  seed?: ComposeSeed
  gmailMode: boolean
  scheduleMessage?: (value: ScheduledMessage, expectedDraft?: GmailDraft) => Promise<boolean>
}) {
  const { gmail, drafts: gmailDrafts } = useNativeMailServices()
  const [identity, setIdentity] = useState(identities[0]?.id || '')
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
  const fileInput = useRef<HTMLInputElement>(null)
  const [showCopies, setShowCopies] = useState(!!(cc || bcc))
  const [files, setFiles] = useState<File[]>([])
  const [includedOriginals, setIncludedOriginals] = useState(false)
  const originalAttachments = loadedDraft ? undefined : seed?.original
  const [sendTime, setSendTime] = useState('')
  const [status, setStatus] = useState(
    loadedDraft?.submissionPending
      ? 'The last send may have succeeded. Check Gmail Sent before discarding this draft or sending again.'
      : seed &&
          loadedDraft &&
          (!seed.draft.replySourceId || seed.draft.replySourceId !== loadedDraft.replySourceId)
        ? 'Your other draft is still open. Finish it or discard it, then try again.'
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
        await gmailDrafts.save(accountId, value)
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
        requestAnimationFrame(() => document.getElementById('native-compose-message')?.focus())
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
      document.getElementById(field)?.focus()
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
      if (local) await gmailDrafts.save(accountId, latest.current)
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
      saved: local,
      files: files.length,
      sendNow: deliverNow,
      undo: () => {
        if (!waiting) return false
        waiting = false
        clearTimeout(timer)
        release()
        onReturn()
        requestAnimationFrame(() => document.getElementById('native-compose-message')?.focus())
        return true
      },
    })
  }
  async function deliver(to: GmailRecipients, staged: NativeAttachmentBytes[]) {
    try {
      const result = await client.send(
        accountId,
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
    } catch {
      // A lost IPC response is ambiguous. Never retry automatically.
      setUncertain(true)
      setStatus('No submission response was received. Check Sent before sending again.')
    }
    release()
    onReturn()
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
  const mode = seed && !loadedDraft ? seed.mode : draft.threading ? 'reply' : quote?.mode || 'new'
  const replying = mode === 'reply' || mode === 'replyAll'
  const Kind =
    mode === 'replyAll'
      ? ReplyAll
      : mode === 'reply'
        ? Reply
        : mode === 'forward'
          ? MailForward
          : PencilEdit
  const locked = confirm || busy || uncertain
  return (
    <section
      aria-label="Compose message"
      className="native-composer"
      aria-busy={busy}
      inert={hidden}
      style={hidden ? { display: 'none' } : undefined}
    >
      <header className="native-compose-heading">
        <h2 className="compose-title">
          <Kind size={16} aria-hidden />
          {mode === 'replyAll'
            ? 'Reply all'
            : mode === 'reply'
              ? 'Reply'
              : mode === 'forward'
                ? 'Forward'
                : 'New message'}
        </h2>
        <div className="native-compose-status">
          <span role="status">
            {!local
              ? 'Not saved as a draft'
              : saveState === 'error'
                ? 'Draft not saved'
                : saveState === 'saving'
                  ? 'Saving…'
                  : saveState === 'saved'
                    ? files.length
                      ? 'Text saved · Files aren’t saved'
                      : 'Draft saved'
                    : null}
          </span>
          <IconButton
            label={local && !uncertain ? 'Save and close' : 'Close composer'}
            disabled={busy}
            onClick={() => void closeDraft(!local)}
          >
            <X size={16} aria-hidden />
          </IconButton>
        </div>
      </header>
      <form
        className="native-compose-form"
        // Problems are explained in the composer instead of the browser’s own bubble.
        noValidate
        onSubmit={submit}
        onKeyDown={(event) => {
          if (
            (event.metaKey || event.ctrlKey) &&
            event.key === 'Enter' &&
            !confirm &&
            !busy &&
            !uncertain
          ) {
            event.preventDefault()
            event.currentTarget.requestSubmit()
          }
        }}
      >
        <fieldset className="native-compose-fields" hidden={confirm} disabled={locked}>
          <div className="compose-addresses">
            <div className="compose-field">
              <label htmlFor="native-compose-from">From</label>
              <Select
                id="native-compose-from"
                value={identity}
                disabled={locked || !identities.length}
                options={
                  identities.length
                    ? identities.map((i) => ({ value: i.id, label: addresses([i]) }))
                    : [{ value: '', label: 'No sending identity' }]
                }
                onValueChange={setIdentity}
              />
            </div>
            <div className="compose-field">
              <label htmlFor="native-compose-to">To</label>
              <input
                id="native-compose-to"
                value={recipient}
                onChange={(event) => autosave({ recipient: event.target.value })}
                placeholder="Email addresses, separated by commas"
                autoFocus={!recipient}
                autoComplete="off"
                spellCheck={false}
                maxLength={10000}
                required
              />
              {gmailMode && !showCopies && (
                <Button
                  variant="ghost"
                  size="small"
                  type="button"
                  aria-expanded={false}
                  onClick={() => {
                    setShowCopies(true)
                    requestAnimationFrame(() =>
                      document.getElementById('native-compose-cc')?.focus(),
                    )
                  }}
                >
                  Cc / Bcc
                </Button>
              )}
            </div>
            {gmailMode && showCopies && (
              <>
                <label className="compose-field">
                  <span>Cc</span>
                  <input
                    id="native-compose-cc"
                    maxLength={10000}
                    value={cc}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => autosave({ cc: event.target.value })}
                  />
                </label>
                <label className="compose-field">
                  <span>Bcc</span>
                  <input
                    id="native-compose-bcc"
                    maxLength={10000}
                    value={bcc}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => autosave({ bcc: event.target.value })}
                  />
                </label>
              </>
            )}
            <label className="compose-field compose-subject">
              <span>Subject</span>
              <input
                value={subject}
                placeholder="Add a subject"
                autoFocus={!!recipient && !subject}
                onChange={(event) => autosave({ subject: event.target.value })}
                maxLength={500}
              />
            </label>
          </div>
          <div className="native-compose-writing">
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
                  requestAnimationFrame(() =>
                    document.getElementById('native-compose-message')?.focus(),
                  )
                }}
              />
            )}
            <textarea
              id="native-compose-message"
              aria-label="Message"
              value={messageBody}
              placeholder={replying ? 'Write your reply…' : 'Write your message…'}
              autoFocus={!!recipient && !!subject}
              onChange={(event) => autosave({ body: event.target.value + quoteSuffix.current })}
              maxLength={Math.max(0, 100000 - quoteSuffix.current.length)}
              required={!files.length && quote?.mode !== 'forward'}
            />
            {quote && (
              <ComposeQuote
                quote={quote}
                onRemove={
                  !locked
                    ? () => {
                        quoteSuffix.current = ''
                        setQuote(undefined)
                        autosave({ body: messageBody })
                      }
                    : undefined
                }
              >
                {draft.replySourceId && (
                  <ReplyConversation
                    accountId={accountId}
                    thread={replyConversation}
                    fallback={quote}
                  />
                )}
              </ComposeQuote>
            )}
          </div>
          {gmailMode && (
            <div className="native-compose-files">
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
              {!!files.length && (
                <>
                  <ul className="grid gap-2" aria-label="Attachments">
                    {files.map((file, index) => (
                      <li
                        key={index}
                        className="flex min-w-0 items-center gap-2 rounded-md border border-border-strong px-3 py-2 text-xs"
                      >
                        <Paperclip size={14} className="shrink-0 text-muted" aria-hidden />
                        <span className="min-w-0 flex-1 break-all">
                          {safeAttachmentName(file.name)}
                        </span>
                        <IconButton
                          label={`Remove ${safeAttachmentName(file.name)}`}
                          onClick={() => setFiles(files.filter((_, i) => i !== index))}
                        >
                          <X size={13} aria-hidden />
                        </IconButton>
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted">
                    Up to 8 MB total. Attached files aren’t saved with drafts.
                  </p>
                </>
              )}
              {originalAttachments && !includedOriginals && (
                <Button
                  type="button"
                  size="small"
                  className="justify-self-start"
                  disabled={busy}
                  onClick={() => void includeOriginalFiles()}
                >
                  <Paperclip size={14} aria-hidden /> Include original attachments
                </Button>
              )}
            </div>
          )}
        </fieldset>
        {!confirm && (
          <div className="compose-controls">
            <div className="flex items-center gap-2">
              {gmailMode && (
                <IconButton
                  label="Attach files"
                  disabled={locked}
                  onClick={() => fileInput.current?.click()}
                >
                  <Paperclip size={16} aria-hidden />
                </IconButton>
              )}
              <span className="text-[11px] text-muted">Plain text</span>
            </div>
            <div className="compose-footer">
              <IconButton
                label="Discard draft"
                disabled={busy}
                onClick={() => void closeDraft(true)}
              >
                <Trash2 size={15} aria-hidden />
              </IconButton>
              {scheduleMessage && !files.length && !draft.threading && (
                <IconButton
                  label="Schedule send"
                  disabled={!identities.length || busy || uncertain}
                  onClick={chooseTime}
                >
                  <Calendar size={15} aria-hidden />
                </IconButton>
              )}
              <Button
                variant="primary"
                type="submit"
                title={navigator.platform.startsWith('Mac') ? 'Send (⌘↵)' : 'Send (Ctrl+Enter)'}
                disabled={!identities.length || busy || uncertain}
              >
                <Send size={14} aria-hidden /> Send
              </Button>
            </div>
          </div>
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
        {invalid && !confirm && (
          <Notice tone="warning" layout="bar" role="alert" className="border-t border-b-0">
            {invalid}
          </Notice>
        )}
        {saveState === 'error' && !status && !uncertain && (
          <Notice
            layout="bar"
            className="border-t border-b-0"
            title="Your draft isn’t being saved."
            action={{ label: 'Try again', run: () => autosave({}), disabled: busy }}
          >
            Keep this message open so you don’t lose it.
          </Notice>
        )}
        {status && (
          <Notice layout="bar" className="border-t border-b-0">
            {status}
          </Notice>
        )}
      </form>
    </section>
  )
}
