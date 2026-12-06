import { useContextMenuTrigger, type ContextMenuEntry } from '@inlark/ui'
import type { ReactNode, RefObject } from 'react'
import type { visibleConversation } from '../../gmail-conversation'
import { MessageLoading } from '../../LoadingStates'
import type { ResponseMode } from '../../mail-actions'
import { NativeMailBody } from '../../NativeMailBody'
import type {
  NativeBody,
  NativeConversation,
  NativeMailProvider,
  NativeMessage,
} from '../contracts'
import { muted } from '../controls'
import { addresses, messageText } from '../formatting'
import type { CachedRemoteResult } from '../queries'
import { FileDownload } from './FileDownload'
import { ReaderToolbar, type ReaderToolbarAction } from './ReaderToolbar'
import { ConversationMessage, LoadThreadMessages, ThreadMessage } from './Thread'
import { UnsubscribeButton } from './UnsubscribeButton'
import './reader.css'

/** Message presentation owns no workspace navigation or unrelated feature state. */
export function NativeReader({
  accountId,
  selected,
  selectedItem,
  provider,
  message,
  conversation,
  conversationEnabled,
  thread,
  sent,
  loadThreadMessages,
  onRespond,
  toolbarActions,
  readerMenu,
  optionsTrigger,
  closeLabel,
  closeMessage,
  children,
}: {
  accountId: string
  selected: string
  selectedItem?: NativeMessage
  provider: NativeMailProvider
  message: CachedRemoteResult<NativeBody>
  conversation: CachedRemoteResult<NativeConversation>
  conversationEnabled: boolean
  thread: ReturnType<typeof visibleConversation>
  sent: boolean
  loadThreadMessages: (side: 'before' | 'after') => void
  onRespond?: (mode: ResponseMode, source?: NativeBody) => void
  toolbarActions: ReaderToolbarAction[]
  readerMenu: ContextMenuEntry[]
  optionsTrigger: RefObject<HTMLButtonElement | null>
  closeLabel: string
  closeMessage: () => void
  children?: ReactNode
}) {
  const readerContext = useContextMenuTrigger(readerMenu, 'Message options')
  return (
    <article
      {...readerContext}
      className="native-reader min-w-0 overflow-auto bg-surface"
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
      />
      <div className="reader-content">
        {message.value ? (
          <>
            <h2 className="reader-subject">{message.value.subject || '(No subject)'}</h2>
            {conversationEnabled && (
              <div className="reader-conversation-status text-xs text-muted" role="status">
                {!conversation.value &&
                  (conversation.error ? (
                    'Conversation history unavailable. This message is still open.'
                  ) : (
                    <span className="quiet-loading-status">Loading conversation…</span>
                  ))}
              </div>
            )}
            {conversation.value?.truncated && (
              <p className="mb-3 text-xs text-muted">
                Showing the latest 100 messages and the selected message.
              </p>
            )}
            <div role="group" className="min-w-0" aria-label="Conversation messages">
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
                  onRespond={onRespond}
                />
              ))}
              <ThreadMessage key={selected} message={message.value} sent={sent}>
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
                  onRespond={onRespond}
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
        ) : message.error ? (
          <p className={muted} role="alert">
            Could not load this message. Try Refresh.
          </p>
        ) : selected ? (
          <MessageLoading
            subject={selectedItem?.subject}
            sender={selectedItem ? addresses(selectedItem.from) : undefined}
          />
        ) : (
          <p className={muted}>Choose a message to read.</p>
        )}
      </div>
    </article>
  )
}
