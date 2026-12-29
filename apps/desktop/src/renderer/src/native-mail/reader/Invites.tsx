import { friendlyError } from '@inlark/core'
import { Notice } from '@inlark/ui'
import { Check, ChevronDown, FileImage } from '@inlark/ui/icons'
import { useQuery } from '@tanstack/react-query'
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { isSubscribedEvent } from '../../CalendarSubscriptions'
import { dateKey, localDate, type CalendarEvent } from '../../calendar'
import {
  addInvite,
  inviteState,
  nextDate,
  removableFromInvite,
  removeInvite,
  savedFromInvite,
  type CalendarInvite,
  type InviteAnswer,
} from '../../calendar-invite'
import { MessageBodyLoading } from '../../LoadingStates'
import { useLocalCalendar } from '../../use-local-calendar'
import { accountOf } from '../combined-ids'
import type { NativeAttachment, NativeBody } from '../contracts'
import { button, primary } from '../controls'
import { previewKind } from '../attachment-preview'
import { inviteFiles, inviteQuery, isCalendarFile } from '../invite-query'
import { sortFiles } from '../message-files'
import { useNativeMailCache, useNativeMailServices } from '../runtime'
import { AttachmentPreview } from './AttachmentPreview'
import { FileDownload } from './FileDownload'
import { inviteAnswers } from './invite-answers'
import './invites.css'

/** How long an email's text waits for its invite before showing without it. */
const inviteWait = 1500

/** Reads the calendar files of an open email. Every part of the reader shares one result. */
function useInvites(accountId: string, emailId: string, attachments: NativeAttachment[]) {
  const { gmail } = useNativeMailServices()
  const hasFiles = inviteFiles(attachments).length > 0
  const query = useQuery({
    ...inviteQuery(gmail, accountId, emailId, attachments),
    enabled: hasFiles,
  })
  return { ...query, hasFiles }
}

/**
 * The text of an email, which waits a moment for an invite above it. Showing the text first
 * would push it down as soon as the invite arrived.
 */
export function AfterInvites({
  accountId,
  emailId,
  attachments = [],
  children,
}: {
  accountId: string
  emailId: string
  attachments?: NativeAttachment[]
  children: ReactNode
}) {
  if (!inviteFiles(attachments).length) return children
  return (
    <InviteWait accountId={accountId} emailId={emailId} attachments={attachments}>
      {children}
    </InviteWait>
  )
}

function InviteWait({
  accountId,
  emailId,
  attachments,
  children,
}: {
  accountId: string
  emailId: string
  attachments: NativeAttachment[]
  children: ReactNode
}) {
  const { isPending } = useInvites(accountId, emailId, attachments)
  const [waited, setWaited] = useState(false)
  const waiting = isPending && !waited
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setWaited(true), inviteWait)
    return () => clearTimeout(timer)
  }, [waiting])
  return waiting ? <MessageBodyLoading /> : children
}

const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' })
const monthName = new Intl.DateTimeFormat(undefined, { month: 'short' })
const shortDate = (key: string, withDay = true) =>
  localDate(key).toLocaleDateString(undefined, {
    ...(withDay ? { weekday: 'short' as const } : {}),
    month: 'short',
    day: 'numeric',
    ...(key.slice(0, 4) !== dateKey().slice(0, 4) ? { year: 'numeric' as const } : {}),
  })
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const time = (value: string) => {
  const [hour, minute] = value.split(':').map(Number)
  return clock.format(new Date(2000, 0, 1, hour, minute))
}
function when(event: CalendarEvent): string {
  const oneDay = event.date === event.endDate
  if (event.allDay)
    return oneDay
      ? `${shortDate(event.date)} · All day`
      : `${shortDate(event.date)} – ${shortDate(event.endDate)}`
  return oneDay
    ? `${shortDate(event.date)} · ${time(event.start)} – ${time(event.end)}`
    : `${shortDate(event.date)}, ${time(event.start)} – ${shortDate(event.endDate)}, ${time(event.end)}`
}

function repeatText(invite: CalendarInvite, adding: boolean): string {
  const count = invite.events.length
  const last = invite.events.reduce((day, event) => (event.date > day ? event.date : day), '')
  return (
    `Repeats ${invite.repeats}` +
    (adding && last
      ? `. Adds ${count === 1 ? 'one date' : `${count} dates`}, through ${shortDate(last, false)}`
      : '')
  )
}

function InviteCard({
  accountId,
  mailbox,
  invite,
  viewDay,
}: {
  /** The account that was invited. */
  accountId: string
  mailbox: string
  invite: CalendarInvite
  viewDay?: (date: string) => void
}) {
  const { calendar, events, blocked } = useLocalCalendar()
  const { gmail } = useNativeMailServices()
  const { activity } = useNativeMailCache()
  useSyncExternalStore(inviteAnswers.subscribe, inviteAnswers.getSnapshot)
  const [undo, setUndo] = useState<{ label: string; run: () => void } | null>(null)
  const [error, setError] = useState('')
  const actions = useRef<HTMLDivElement>(null)
  // The pressed button is replaced by others, so keyboard focus moves on to them.
  const moveFocus = useRef(false)
  useLayoutEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    actions.current?.querySelector('button')?.focus()
  })
  const subscribed = useMemo(() => !!invite.feedId && isSubscribedEvent(invite.feedId), [invite])
  const today = dateKey()
  const saved = savedFromInvite(invite, events)
  const state = inviteState(invite, events, today)
  const removable = removableFromInvite(invite, events, today)
  // What the calendar holds may have been edited there; the email's own details matter until then.
  const shown = nextDate(
    (state === 'added' || state === 'older') && saved.length ? saved : invite.events,
    today,
  )
  const cancelledDate = shown ?? nextDate(saved, today)
  const event = invite.cancelled ? cancelledDate : shown
  const inOther = state === 'new' && subscribed
  const current = nextDate(saved, today)
  const moved =
    current && event && !invite.repeats && when(current) !== when(event) ? when(current) : ''

  function run(label: string, change: () => () => void) {
    setError('')
    try {
      const revert = change()
      moveFocus.current = true
      setUndo({
        label,
        run: () => {
          setError('')
          try {
            revert()
            moveFocus.current = true
          } catch {
            setError('Your calendar has changed since, so this can’t be undone here.')
          }
          setUndo(null)
        },
      })
    } catch (cause) {
      setError(friendlyError(cause, 'Could not save to your calendar. Nothing was changed.'))
    }
  }
  const add = (label: string) => run(label, () => addInvite(calendar, invite, today))
  const remove = () =>
    run('Removed from your calendar.', () => removeInvite(calendar, invite, today))

  const given = inviteAnswers.state(accountId, invite)
  const answered = given?.current ? given : undefined
  const sending = answered?.sending
  const undoable = useSyncExternalStore(
    activity.subscribe,
    () => !!activity.getSnapshot().find((entry) => entry.id === sending)?.undo,
  )
  const canAnswer = !!invite.reply && ['new', 'added', 'update'].includes(state)
  const asking = canAnswer && !answered
  /** Accepting puts the event in the calendar and declining takes it out; undo reverses both. */
  function answer(choice: InviteAnswer) {
    setError('')
    setUndo(null)
    let restore: (() => void) | undefined
    try {
      if (blocked) restore = undefined
      else if (choice === 'accepted') {
        if (!inOther && state !== 'added') restore = addInvite(calendar, invite, today)
      } else if (saved.length)
        // Dates of a series that already took place stay.
        restore = removeInvite(calendar, { ...invite, cancelled: true }, today)
    } catch (cause) {
      setError(friendlyError(cause, 'Could not save to your calendar. Your answer wasn’t sent.'))
      return
    }
    moveFocus.current = true
    inviteAnswers.send({ gmail, activity, accountId, mailbox, invite, answer: choice, restore })
  }

  const status =
    state === 'cancelled'
      ? 'The organizer canceled this.'
      : state === 'older'
        ? 'Your calendar has a newer version of this.'
        : state === 'update'
          ? moved
            ? `Your calendar still has ${moved}.`
            : 'This changes the event in your calendar.'
          : state === 'ended'
            ? 'This has already happened.'
            : state === 'unreadable'
              ? 'inlark couldn’t read when this happens. You can download the invite to open it elsewhere.'
              : inOther
                ? 'Already in a calendar you subscribe to.'
                : state === 'new' && invite.asksForReply && !invite.reply
                  ? 'Adding this doesn’t reply to the organizer.'
                  : ''
  const answerNote = !asking
    ? ''
    : (given ? `You ${given.answer} an earlier version. ` : '') +
      `Your answer goes to ${invite.reply!.to}.`
  const canView =
    !sending && viewDay && event && (saved.length > 0 || inOther) && state !== 'cancelled'
  return (
    <section className="invite" aria-label={`Event: ${invite.title}`}>
      {event && (
        <div className="invite-day" aria-hidden>
          <span>{monthName.format(localDate(event.date))}</span>
          <strong>{localDate(event.date).getDate()}</strong>
          <span>{weekday.format(localDate(event.date))}</span>
        </div>
      )}
      <div className="invite-details">
        <h3 className={state === 'cancelled' ? 'invite-cancelled' : undefined}>
          {event?.title ?? invite.title}
        </h3>
        {event && <p className="invite-when">{when(event)}</p>}
        {invite.repeats && state !== 'cancelled' && (
          <p>{repeatText(invite, state === 'new' && !inOther && !answered)}</p>
        )}
        {event?.location && <p>{event.location}</p>}
        {invite.organizer && <p>Organized by {invite.organizer}</p>}
        {status && <p className="invite-status">{status}</p>}
        {answerNote && <p className="invite-status">{answerNote}</p>}
        {error && <Notice className="mt-2">{error}</Notice>}
        <div className="invite-actions" ref={actions}>
          {asking && (
            <>
              <button
                type="button"
                className={primary + ' text-xs'}
                onClick={() => answer('accepted')}
              >
                Accept
              </button>
              <button
                type="button"
                className={button + ' text-xs'}
                onClick={() => answer('declined')}
              >
                Decline
              </button>
            </>
          )}
          {answered && (
            <span className="invite-added" role="status">
              {sending ? (
                answered.answer === 'accepted' ? (
                  'Accepting…'
                ) : (
                  'Declining…'
                )
              ) : answered.answer === 'accepted' ? (
                <>
                  <Check size={14} aria-hidden /> Accepted
                </>
              ) : (
                'Declined'
              )}
            </span>
          )}
          {sending && undoable && (
            <button
              type="button"
              className={button + ' text-xs'}
              onClick={() => {
                moveFocus.current = true
                activity.takeUndo(sending)?.()
              }}
            >
              Undo
            </button>
          )}
          {state === 'new' && !inOther && !sending && answered?.answer !== 'declined' && (
            <button
              type="button"
              className={(asking ? 'invite-quiet' : primary) + ' text-xs'}
              disabled={blocked}
              onClick={() => add('')}
            >
              {asking ? 'Add without replying' : 'Add to calendar'}
            </button>
          )}
          {state === 'update' && !sending && (
            <button
              type="button"
              className={(asking ? 'invite-quiet' : primary) + ' text-xs'}
              onClick={() => add('Updated in your calendar.')}
            >
              {asking ? 'Update without replying' : 'Update calendar'}
            </button>
          )}
          {state === 'added' && !answered && (
            <span className="invite-added">
              <Check size={14} aria-hidden /> In your calendar
            </span>
          )}
          {canView && (
            <button
              type="button"
              className={button + ' text-xs'}
              onClick={() => viewDay((current ?? event).date)}
            >
              View in calendar
            </button>
          )}
          {((state === 'added' && !answered) || state === 'cancelled') && removable.length > 0 && (
            <button
              type="button"
              className={(state === 'cancelled' ? button : 'invite-quiet') + ' text-xs'}
              onClick={remove}
            >
              {state === 'cancelled' ? 'Remove from calendar' : 'Remove'}
            </button>
          )}
          {canAnswer && answered && !sending && (
            <button
              type="button"
              className="invite-quiet text-xs"
              onClick={() => answer(answered.answer === 'accepted' ? 'declined' : 'accepted')}
            >
              {answered.answer === 'accepted' ? 'Decline instead' : 'Accept instead'}
            </button>
          )}
          {undo?.label && (
            <button type="button" className="invite-quiet text-xs" onClick={undo.run}>
              Undo
            </button>
          )}
          <span role="status" className={undo?.label ? 'invite-note' : 'sr-only'}>
            {undo ? undo.label || 'Added to your calendar.' : ''}
          </span>
        </div>
        {blocked && (
          <p className="invite-status">
            Your saved calendar couldn’t be read, so nothing can be added to it.
          </p>
        )}
      </div>
    </section>
  )
}

/** The events an email offers, each with its own way into the calendar. */
export function MessageInvites({
  accountId,
  emailId,
  attachments,
  viewDay,
}: {
  accountId: string
  emailId: string
  attachments: NativeAttachment[]
  /** Opens the calendar on a day. Left out while that would interrupt something. */
  viewDay?: (date: string) => void
}) {
  const invites = useInvites(accountId, emailId, attachments)
  const [all, setAll] = useState(false)
  if (!invites.hasFiles) return null
  if (invites.isPending)
    return (
      <p className="invite invite-loading" role="status">
        <span>Reading the invite…</span>
      </p>
    )
  if (!invites.data)
    return (
      <Notice
        tone="warning"
        title="This invite couldn’t be read."
        action={{
          label: 'Try again',
          run: () => void invites.refetch(),
          disabled: invites.isFetching,
        }}
      >
        You can still download it from the attachments.
      </Notice>
    )
  if (!invites.data.length) return null
  const shown = all ? invites.data : invites.data.slice(0, 3)
  return (
    <div className="grid gap-2">
      {shown.map((invite) => (
        <InviteCard
          key={invite.key + invite.occurrenceIds.join()}
          accountId={accountOf(emailId) ?? accountId}
          mailbox={accountId}
          invite={invite}
          viewDay={viewDay}
        />
      ))}
      {invites.data.length > shown.length && (
        <button
          type="button"
          className="invite-quiet justify-self-start text-xs"
          onClick={() => setAll(true)}
        >
          Show {invites.data.length - shown.length} more events
        </button>
      )}
    </div>
  )
}

/** Attached files, without the unnamed calendar part that the event above already shows. */
/** The files attached to an email, shown before its text. */
export function MessageFiles({
  accountId,
  emailId,
  body,
}: {
  accountId: string
  emailId: string
  body: NativeBody
}) {
  const { data, hasFiles, isPending } = useInvites(accountId, emailId, body.attachments ?? [])
  // An unnamed calendar file is left out from the start, and listed only if its invite can't be shown.
  const shown =
    (hasFiles && isPending) ||
    (!!data?.length && data.every((invite) => invite.cancelled || invite.events.length))
  const files = sortFiles(body).files.filter(
    (file) => !(shown && isCalendarFile(file) && file.filename === `attachment-${file.id}`),
  )
  if (!files.length) return null
  return (
    <FileList label="Attachments" accountId={accountId} emailId={emailId} attachments={files} />
  )
}

/** Signature logos and other small pictures, out of the way after the text until asked for. */
export function MessagePictures({
  accountId,
  emailId,
  body,
}: {
  accountId: string
  emailId: string
  body: NativeBody
}) {
  const [open, setOpen] = useState(false)
  const { pictures } = sortFiles(body)
  if (!pictures.length) return null
  return (
    <div className="mt-2 grid justify-items-start gap-1.5">
      <button
        type="button"
        className="message-pictures-toggle"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <FileImage size={14} aria-hidden />
        {pictures.length} small {pictures.length === 1 ? 'image' : 'images'}
        <ChevronDown size={13} className={open ? 'rotate-180' : undefined} aria-hidden />
      </button>
      {open && (
        <FileList
          label="Small images"
          accountId={accountId}
          emailId={emailId}
          attachments={pictures}
        />
      )}
    </div>
  )
}

function FileList({
  label,
  accountId,
  emailId,
  attachments,
}: {
  label: string
  accountId: string
  emailId: string
  attachments: NativeAttachment[]
}) {
  const [previewing, setPreviewing] = useState<string | null>(null)
  const opener = useRef<HTMLElement | null>(null)
  const previewable = attachments.filter(previewKind)
  return (
    <>
      <ul className="message-files" aria-label={label}>
        {attachments.map((file) => (
          <FileDownload
            key={emailId + ':' + file.id}
            accountId={accountId}
            emailId={emailId}
            file={file}
            preview={
              previewKind(file)
                ? (from) => {
                    opener.current = from
                    setPreviewing(file.id)
                  }
                : undefined
            }
          />
        ))}
      </ul>
      {previewing !== null && (
        <AttachmentPreview
          accountId={accountId}
          emailId={emailId}
          files={previewable}
          selected={previewing}
          select={setPreviewing}
          close={() => setPreviewing(null)}
          opener={opener}
        />
      )}
    </>
  )
}
