import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  MailForward,
  Paperclip,
  Reply,
  ReplyAll,
} from '@inlark/ui/icons'
import { IconButton, Notice } from '@inlark/ui'
import { useRef, useState, type ReactNode } from 'react'
import { MessageBodyLoading } from '../../LoadingStates'
import { NativeMailBody } from '../../NativeMailBody'
import { conversationPageSize } from '../../gmail-conversation'
import type { ResponseMode } from '../../mail-actions'
import { nativeMailKeys } from '../../native-mail-cache'
import type { NativeBody, NativeMessage } from '../contracts'
import { addresses, messageSnippet, messageText, when } from '../formatting'
import { useCachedRemote } from '../queries'
import { useNativeMailServices } from '../runtime'
import { sortFiles } from '../message-files'
import { AfterInvites, MessageFiles, MessageInvites, MessagePictures } from './Invites'

function threadDate(message: NativeMessage): string {
  const date = message.receivedAt ? new Date(message.receivedAt) : null
  return date && !Number.isNaN(date.valueOf())
    ? date.toLocaleString([], {
        month: 'short',
        day: 'numeric',
        ...(date.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' as const } : {}),
        hour: 'numeric',
        minute: '2-digit',
      })
    : ''
}

export function ThreadMessage({
  message,
  sent,
  children,
  onRespond,
  allowReply = true,
  headerAction,
  reply,
}: {
  message: NativeMessage
  sent?: boolean
  children: ReactNode
  onRespond?: (mode: ResponseMode) => void
  allowReply?: boolean
  /** A control at the end of the header, such as folding the message. */
  headerAction?: ReactNode
  /** The place for a reply being written to this message. */
  reply?: ReactNode
}) {
  const dateLabel = threadDate(message)
  return (
    <section className="min-w-0 border-t border-border pt-3 pb-5" aria-label="Conversation message">
      <header className="thread-message-header">
        <div className="thread-message-sender">
          {message.from?.length ? (
            message.from.map((sender, index) => (
              <span key={index}>
                {index > 0 && ', '}
                <span className="font-semibold text-foreground">{sender.name || sender.email}</span>
                {sender.name && sender.name !== sender.email && (
                  <span className="ml-1.5 text-muted">&lt;{sender.email}&gt;</span>
                )}
              </span>
            ))
          ) : (
            <span className="font-semibold">Unknown sender</span>
          )}
          {sent && (
            <span className="ml-2 rounded bg-raised px-1.5 py-0.5 text-[10px] text-muted">
              Sent
            </span>
          )}
        </div>
        <div className="thread-message-details">
          {dateLabel && (
            <time dateTime={message.receivedAt!} title={when(message.receivedAt)}>
              {dateLabel}
            </time>
          )}
          {onRespond && (
            <div
              role="group"
              aria-label="Message response actions"
              className="flex shrink-0 gap-0.5"
            >
              {allowReply && (
                <>
                  <IconButton label="Reply to this message" onClick={() => onRespond('reply')}>
                    <Reply size={15} aria-hidden />
                  </IconButton>
                  <IconButton
                    label="Reply all to this message"
                    onClick={() => onRespond('replyAll')}
                  >
                    <ReplyAll size={15} aria-hidden />
                  </IconButton>
                </>
              )}
              <IconButton label="Forward this message" onClick={() => onRespond('forward')}>
                <MailForward size={15} aria-hidden />
              </IconButton>
            </div>
          )}
          {headerAction}
        </div>
      </header>
      {children}
      {reply}
    </section>
  )
}

/** An earlier message on one line. The whole line opens it. */
function FoldedMessage({
  message,
  snippet,
  hasAttachment,
  open,
  buttonRef,
}: {
  message: NativeMessage
  snippet: string
  hasAttachment: boolean
  open: () => void
  buttonRef: (button: HTMLButtonElement | null) => void
}) {
  const unread = message.keywords !== undefined && !message.keywords.$seen
  return (
    <section className="min-w-0 border-t border-border py-1" aria-label="Conversation message">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={false}
        title="Show message"
        className="thread-message-folded"
        onClick={open}
      >
        {unread && (
          <span
            className="size-1.5 shrink-0 rounded-full bg-primary"
            role="img"
            aria-label="Unread"
          />
        )}
        <span className="thread-message-folded-sender">
          {message.from?.map((sender) => sender.name || sender.email).join(', ') ||
            'Unknown sender'}
        </span>
        {message.sent && (
          <span className="shrink-0 rounded bg-raised px-1.5 py-0.5 text-[10px] text-muted">
            Sent
          </span>
        )}
        <span className="min-w-0 flex-1 truncate text-muted">{snippet}</span>
        {hasAttachment && (
          <Paperclip size={12} className="shrink-0 text-muted" aria-label="Has attachments" />
        )}
        <span className="shrink-0 text-[11px] text-muted">{threadDate(message)}</span>
      </button>
    </section>
  )
}

export function ConversationMessage({
  item,
  accountId,
  onRespond,
  foldable = false,
  reply,
  viewDay,
}: {
  item: NativeMessage
  accountId: string
  onRespond?: (mode: ResponseMode, body: NativeBody) => void
  /** Starts as a single line that opens on request. */
  foldable?: boolean
  reply?: ReactNode
  viewDay?: (date: string) => void
}) {
  const [folded, setFolded] = useState(foldable)
  // Folding swaps one button for another, so keyboard focus follows to the new one.
  const moveFocus = useRef(false)
  const toggleRef = (button: HTMLButtonElement | null) => {
    if (!button || !moveFocus.current) return
    moveFocus.current = false
    button.focus()
  }
  const toggle = (next: boolean) => {
    moveFocus.current = true
    setFolded(next)
  }
  const { gmail } = useNativeMailServices()
  const body = useCachedRemote<NativeBody>(
    nativeMailKeys.message('gmail', accountId, item.id),
    () => gmail.message(accountId, item.id),
  )
  const loadedBody = body.value
  if (folded && !reply)
    return (
      <FoldedMessage
        message={item}
        snippet={
          loadedBody
            ? messageSnippet(loadedBody)
            : body.error
              ? 'This message couldn’t be loaded.'
              : (item.preview ?? '')
        }
        hasAttachment={loadedBody ? sortFiles(loadedBody).files.length > 0 : item.hasAttachment}
        open={() => toggle(false)}
        buttonRef={toggleRef}
      />
    )
  return (
    <ThreadMessage
      message={item}
      headerAction={
        foldable && (
          <IconButton
            ref={toggleRef}
            label="Hide message"
            aria-expanded
            onClick={() => toggle(true)}
          >
            <ChevronUp size={15} aria-hidden />
          </IconButton>
        )
      }
      sent={item.sent}
      allowReply={!item.sent}
      reply={reply}
      onRespond={onRespond && loadedBody ? (mode) => onRespond(mode, loadedBody) : undefined}
    >
      <div className="mt-2 grid gap-2.5">
        {item.to?.length ? (
          <p className="break-words text-xs text-muted">To: {addresses(item.to)}</p>
        ) : null}
        {loadedBody ? (
          <>
            {!!loadedBody.attachments?.length && (
              <MessageInvites
                accountId={accountId}
                emailId={item.id}
                attachments={loadedBody.attachments}
                viewDay={viewDay}
              />
            )}
            <MessageFiles accountId={accountId} emailId={item.id} body={loadedBody} />
            <AfterInvites
              accountId={accountId}
              emailId={item.id}
              attachments={loadedBody.attachments}
            >
              <NativeMailBody
                key={item.id}
                html={loadedBody.htmlBody}
                text={() => messageText(loadedBody)}
              />
              <MessagePictures accountId={accountId} emailId={item.id} body={loadedBody} />
            </AfterInvites>
          </>
        ) : body.error ? (
          <Notice
            title="This message couldn’t be loaded."
            action={body.retry && { label: 'Try again', run: body.retry, disabled: body.fetching }}
          >
            {body.errorMessage}
          </Notice>
        ) : (
          <MessageBodyLoading />
        )}
      </div>
    </ThreadMessage>
  )
}

const dayLabel = (message?: NativeMessage) => {
  const date = message?.receivedAt ? new Date(message.receivedAt) : null
  return date && !Number.isNaN(date.valueOf())
    ? date.toLocaleDateString([], {
        month: 'short',
        day: 'numeric',
        ...(date.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' as const } : {}),
      })
    : ''
}

/**
 * Everything before the open message, on one line under the subject. The line's space is there
 * from the start, so a conversation that arrives after its message never moves it.
 */
export function EarlierMessages({
  earlier,
  shown,
  hidden,
  loadMore,
  replyingTo,
  problem,
  truncated = false,
  children,
}: {
  /** Every earlier message, oldest first. */
  earlier: NativeMessage[]
  /** The latest of them, which are ready to show. */
  shown: NativeMessage[]
  hidden: number
  loadMore: () => void
  replyingTo?: string
  /** Set when the conversation could not be loaded. */
  problem?: { retry?: () => void; retrying: boolean }
  /** Gmail's oldest messages were left out. */
  truncated?: boolean
  children: (message: NativeMessage) => ReactNode
}) {
  const [opened, setOpened] = useState(false)
  if (!earlier.length)
    return (
      <div className="thread-earlier">
        {problem && (
          <p className="thread-earlier-problem" role="status">
            <span className="truncate">The rest of this conversation couldn’t be loaded.</span>
            {problem.retry && (
              <button type="button" disabled={problem.retrying} onClick={problem.retry}>
                Try again
              </button>
            )}
          </p>
        )}
      </div>
    )
  // A reply being written to one of these messages must stay in view.
  const open = opened || earlier.some((message) => message.id === replyingTo)
  const unread = earlier.filter((message) => message.keywords && !message.keywords.$seen).length
  const people = [
    ...new Set(
      earlier.map((message) =>
        message.sent ? 'You' : message.from?.[0]?.name || message.from?.[0]?.email || '',
      ),
    ),
  ].filter(Boolean)
  const days = [...new Set([dayLabel(earlier[0]), dayLabel(earlier.at(-1))])].filter(Boolean)
  return (
    <>
      <div className="thread-earlier">
        <button
          type="button"
          className="thread-message-folded"
          aria-expanded={open}
          onClick={() => {
            if (!open && hidden > 0) loadMore()
            setOpened(!open)
          }}
        >
          <ChevronRight
            size={14}
            className={'shrink-0 text-muted' + (open ? ' rotate-90' : '')}
            aria-hidden
          />
          <span className="shrink-0 font-medium">
            {earlier.length} earlier {earlier.length === 1 ? 'message' : 'messages'}
          </span>
          {unread > 0 && (
            <span className="flex shrink-0 items-center gap-1.5 text-primary">
              <span className="size-1.5 rounded-full bg-primary" aria-hidden />
              {unread} unread
            </span>
          )}
          <span className="min-w-0 flex-1 truncate text-muted">
            {people.slice(0, 3).join(', ')}
            {people.length > 3 && ` +${people.length - 3}`}
          </span>
          <span className="shrink-0 text-[11px] text-muted">{days.join(' – ')}</span>
        </button>
      </div>
      {open && (
        <>
          {truncated && (
            <p className="border-t border-border py-2 text-xs text-muted">
              Showing the latest 100 messages and the selected message.
            </p>
          )}
          {hidden > 0 && (
            <LoadThreadMessages direction="earlier" count={hidden} onClick={loadMore} />
          )}
          {shown.map(children)}
        </>
      )}
    </>
  )
}

export function LoadThreadMessages({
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
