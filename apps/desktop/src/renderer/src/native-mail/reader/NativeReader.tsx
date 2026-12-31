import { useContextMenuTrigger, type ContextMenuEntry, Notice } from '@inlark/ui'
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import type { visibleConversation } from '../../gmail-conversation'
import { MessageBodyLoading, MessageLoading } from '../../LoadingStates'
import type { ResponseMode } from '../../mail-actions'
import { NativeMailBody } from '../../NativeMailBody'
import type {
  NativeBody,
  NativeConversation,
  NativeMailProvider,
  NativeMessage,
} from '../contracts'
import { muted } from '../controls'
import { MessageText } from './MessageText'
import { addresses, messageText } from '../formatting'
import type { CachedRemoteResult } from '../queries'
import { AfterInvites, MessageFiles, MessageInvites, MessagePictures } from './Invites'
import { ReaderToolbar, type ReaderToolbarAction } from './ReaderToolbar'
import { ConversationMessage, EarlierMessages, LoadThreadMessages, ThreadMessage } from './Thread'
import { UnsubscribeButton } from './UnsubscribeButton'
import './reader.css'

/** Message presentation owns no workspace navigation or unrelated feature state. */
export function NativeReader({
  accountId,
  selected,
  selectedItem,
  provider,
  message,
  savedText,
  conversation,
  conversationEnabled,
  thread,
  earlier = thread.before,
  sent,
  loadThreadMessages,
  onRespond,
  toolbarActions,
  readerMenu,
  optionsTrigger,
  closeLabel,
  closeMessage,
  back,
  full = back !== undefined,
  step,
  replyingTo,
  replySlot,
  viewDay,
  children,
}: {
  accountId: string
  selected: string
  selectedItem?: NativeMessage
  provider: NativeMailProvider
  message: CachedRemoteResult<NativeBody>
  /** The words saved on this device, for when the email itself can't be loaded. */
  savedText?: string | null
  conversation: CachedRemoteResult<NativeConversation>
  conversationEnabled: boolean
  thread: ReturnType<typeof visibleConversation>
  /** Every earlier message, including those not shown yet. */
  earlier?: NativeMessage[]
  sent: boolean
  loadThreadMessages: (side: 'before' | 'after') => void
  onRespond?: (mode: ResponseMode, source?: NativeBody) => void
  toolbarActions: ReaderToolbarAction[]
  readerMenu: ContextMenuEntry[]
  optionsTrigger: RefObject<HTMLButtonElement | null>
  closeLabel: string
  closeMessage: () => void
  /** Set when the message has the screen to itself: the name of the list it returns to. */
  back?: string
  /** The mail list's own reader, alone or beside the list, rather than a project's. */
  full?: boolean
  step?: { previous?: () => void; next?: () => void }
  /** The message being answered, which leaves room for the reply under it. */
  replyingTo?: string
  replySlot?: (slot: HTMLElement | null) => void
  /** Opens the calendar on a day. */
  viewDay?: (date: string) => void
  children?: ReactNode
}) {
  const body = message.value
  const replyTo = (id: string) =>
    id === replyingTo ? <div ref={replySlot} className="reply-slot" /> : undefined
  const readerContext = useContextMenuTrigger(readerMenu, 'Message options')
  const reader = useRef<HTMLElement>(null)
  // The arrow keys and Space scroll the message as soon as it opens.
  useLayoutEffect(() => {
    if (!full || !reader.current) return
    reader.current.scrollTop = 0
    reader.current.focus({ preventScroll: true })
  }, [full, selected])
  return (
    <article
      {...readerContext}
      ref={reader}
      tabIndex={full ? -1 : undefined}
      className={`native-reader min-w-0 overflow-auto focus-visible:outline-none ${full ? 'reader-alone bg-background' : 'bg-surface'}`}
      aria-label="Message reader"
    >
      <ReaderToolbar
        ready={!!message.value}
        onRespond={onRespond}
        actions={toolbarActions}
        menu={readerMenu}
        optionsTrigger={optionsTrigger}
        closeLabel={closeLabel}
        onClose={closeMessage}
        back={back}
        step={step}
      />
      <div className="reader-content">
        {message.value ? (
          <>
            <h2 className="reader-subject">{message.value.subject || '(No subject)'}</h2>
            <div role="group" className="min-w-0" aria-label="Conversation messages">
              <EarlierMessages
                key={'earlier:' + selected}
                earlier={earlier}
                shown={thread.before}
                hidden={thread.hiddenBefore}
                loadMore={() => loadThreadMessages('before')}
                replyingTo={replyingTo}
                truncated={conversation.value?.truncated}
                problem={
                  conversationEnabled && !conversation.value && conversation.error
                    ? { retry: conversation.retry, retrying: conversation.fetching }
                    : undefined
                }
              >
                {(item) => (
                  <ConversationMessage
                    key={item.id}
                    item={item}
                    foldable
                    accountId={accountId}
                    onRespond={onRespond}
                    viewDay={viewDay}
                    reply={replyTo(item.id)}
                  />
                )}
              </EarlierMessages>
              <ThreadMessage
                key={selected}
                message={message.value}
                sent={sent}
                reply={replyTo(selected)}
              >
                <div className="mt-2">
                  <header className="mb-3 grid gap-1.5">
                    {!!message.value.to?.length && (
                      <p className={muted + ' break-words'}>To: {addresses(message.value.to)}</p>
                    )}
                    {children}
                    {provider === 'gmail' && message.value.unsubscribe?.host && (
                      <UnsubscribeButton
                        key={selected + ':' + message.value.unsubscribe.host}
                        accountId={accountId}
                        emailId={selected}
                        host={message.value.unsubscribe.host}
                      />
                    )}
                    {provider === 'gmail' && !!message.value.attachments?.length ? (
                      <>
                        <MessageInvites
                          key={selected}
                          accountId={accountId}
                          emailId={selected}
                          attachments={message.value.attachments}
                          viewDay={viewDay}
                        />
                        <MessageFiles
                          accountId={accountId}
                          emailId={selected}
                          body={message.value}
                        />
                      </>
                    ) : (
                      message.value.hasAttachment && (
                        <p className={muted}>
                          No downloadable attachments were available for this message.
                        </p>
                      )
                    )}
                  </header>
                  <AfterInvites
                    key={selected + ':text'}
                    accountId={accountId}
                    emailId={selected}
                    attachments={provider === 'gmail' ? message.value.attachments : undefined}
                  >
                    {provider === 'gmail' ? (
                      <>
                        <MessageText
                          key={selected}
                          accountId={accountId}
                          emailId={selected}
                          body={message.value}
                        />
                        <MessagePictures
                          key={selected + ':pictures'}
                          accountId={accountId}
                          emailId={selected}
                          body={message.value}
                        />
                      </>
                    ) : (
                      <NativeMailBody
                        key={selected}
                        html={message.value.htmlBody}
                        text={() => messageText(body!)}
                      />
                    )}
                  </AfterInvites>
                </div>
              </ThreadMessage>
              {thread.after.map((item) => (
                <ConversationMessage
                  key={item.id}
                  item={item}
                  accountId={accountId}
                  onRespond={onRespond}
                  viewDay={viewDay}
                  reply={replyTo(item.id)}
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
        ) : message.error && savedText && selectedItem ? (
          <>
            <h2 className="reader-subject">{selectedItem.subject || '(No subject)'}</h2>
            <div className="thread-earlier" />
            <ThreadMessage message={selectedItem}>
              <div className="mt-2">
                {!!selectedItem.to?.length && (
                  <p className={muted + ' mb-3 break-words'}>To: {addresses(selectedItem.to)}</p>
                )}
                <Notice
                  className="mb-4"
                  action={
                    message.retry && {
                      label: 'Try again',
                      run: message.retry,
                      disabled: message.fetching,
                    }
                  }
                >
                  Gmail can’t be reached, so this is only the text saved on this device.
                </Notice>
                <p className="break-words whitespace-pre-wrap">{savedText}</p>
              </div>
            </ThreadMessage>
          </>
        ) : message.error ? (
          <Notice
            layout="page"
            title="This message couldn’t be loaded."
            action={
              message.retry && {
                label: 'Try again',
                run: message.retry,
                disabled: message.fetching,
              }
            }
          >
            {message.errorMessage}
          </Notice>
        ) : selectedItem ? (
          // The same shape as the finished email, so its text appears without moving the rest.
          <>
            <h2 className="reader-subject">{selectedItem.subject || '(No subject)'}</h2>
            <div className="thread-earlier" />
            <ThreadMessage message={selectedItem}>
              <div className="mt-2">
                {!!selectedItem.to?.length && (
                  <p className={muted + ' mb-3 break-words'}>To: {addresses(selectedItem.to)}</p>
                )}
                <MessageBodyLoading />
              </div>
            </ThreadMessage>
          </>
        ) : selected ? (
          <MessageLoading />
        ) : (
          <p className={muted}>Choose a message to read.</p>
        )}
      </div>
    </article>
  )
}
