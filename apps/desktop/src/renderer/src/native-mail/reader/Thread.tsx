import { ChevronDown, ChevronUp, MailForward, Reply, ReplyAll } from '@inlark/ui/icons'
import { IconButton } from '@inlark/ui'
import type { ReactNode } from 'react'
import { MessageBodyLoading } from '../../LoadingStates'
import { NativeMailBody } from '../../NativeMailBody'
import { conversationPageSize } from '../../gmail-conversation'
import type { ResponseMode } from '../../mail-actions'
import { nativeMailKeys } from '../../native-mail-cache'
import type { NativeBody, NativeMessage } from '../contracts'
import { muted } from '../controls'
import { addresses, messageText, when } from '../formatting'
import { useCachedRemote } from '../queries'
import { useNativeMailServices } from '../runtime'
import { FileDownload } from './FileDownload'

export function ThreadMessage({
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
  const date = message.receivedAt ? new Date(message.receivedAt) : null
  const dateLabel =
    date && !Number.isNaN(date.valueOf())
      ? date.toLocaleString([], {
          month: 'short',
          day: 'numeric',
          ...(date.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' as const } : {}),
          hour: 'numeric',
          minute: '2-digit',
        })
      : ''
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
        </div>
      </header>
      {children}
    </section>
  )
}

export function ConversationMessage({
  item,
  accountId,
  onRespond,
}: {
  item: NativeMessage
  accountId: string
  onRespond?: (mode: ResponseMode, body: NativeBody) => void
}) {
  const { gmail } = useNativeMailServices()
  const body = useCachedRemote<NativeBody>(
    nativeMailKeys.message('gmail', accountId, item.id),
    () => gmail.message(accountId, item.id),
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
        ) : body.error ? (
          <p className={muted} role="alert">
            Could not load this message. Try Refresh.
          </p>
        ) : (
          <MessageBodyLoading />
        )}
      </div>
    </ThreadMessage>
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
