import { Notice } from '@inlark/ui'
import { NativeMailBody } from '../../NativeMailBody'
import { MessageBodyLoading } from '../../LoadingStates'
import { useNativeMailServices, useNativeMailCache } from '../runtime'
import { nativeMailKeys } from '../../native-mail-cache'
import { MessageText } from '../reader/MessageText'
import { ThreadMessage } from '../reader/Thread'
import type { useReplyConversation } from './useReplyConversation'
import type { ComposeQuote } from '../../compose-quote-format'
import '../reader/reader.css'

export function ReplyConversation({
  accountId,
  thread,
  fallback,
}: {
  accountId: string
  thread: ReturnType<typeof useReplyConversation>
  fallback: ComposeQuote
}) {
  const { gmail } = useNativeMailServices()
  const cache = useNativeMailCache()
  const sourceId = thread.sourceId
  return (
    <div className="reply-conversation" aria-label="Full conversation">
      {thread.pending && (
        <p role="status" className="reply-assist-note">
          Loading conversation…
        </p>
      )}
      {thread.original.error && (
        <Notice
          className="my-2"
          action={{
            label: 'Try again',
            run: () => {
              if (sourceId)
                void cache.client
                  .fetchQuery({
                    queryKey: nativeMailKeys.message('gmail', accountId, sourceId),
                    queryFn: () => gmail.message(accountId, sourceId),
                    staleTime: 0,
                  })
                  .catch(() => {})
            },
          }}
        >
          {'The original message couldn’t load. Your saved quote is still available.'}
        </Notice>
      )}
      {thread.conversation.error && (
        <Notice
          className="my-2"
          action={{
            label: 'Try again',
            run: () => {
              if (sourceId)
                void cache.client
                  .fetchQuery({
                    queryKey: nativeMailKeys.conversation(accountId, sourceId),
                    queryFn: () => gmail.conversation(accountId, sourceId),
                    staleTime: 0,
                  })
                  .catch(() => {})
            },
          }}
        >
          {'Conversation history couldn’t load. Your original message is below.'}
        </Notice>
      )}
      {thread.conversation.value?.truncated && (
        <p className="reply-assist-note">
          Showing the latest 100 messages and the original message.
        </p>
      )}
      {thread.messages.map(({ message, body }) => (
        <ThreadMessage key={message.id} message={message} sent={message.sent}>
          <div className="mt-3">
            {body.data ? (
              <MessageText accountId={accountId} emailId={message.id} body={body.data} />
            ) : body.isError ? (
              <Notice
                className="my-2"
                action={{ label: 'Try again', run: () => void body.refetch() }}
              >
                This message couldn’t load.
              </Notice>
            ) : (
              <MessageBodyLoading />
            )}
          </div>
        </ThreadMessage>
      ))}
      {thread.messages.length === 0 && <NativeMailBody html={fallback.html} text={fallback.text} />}
    </div>
  )
}
