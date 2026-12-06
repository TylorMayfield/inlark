import { useQueries } from '@tanstack/react-query'
import { conversationTimeline } from '../../gmail-conversation'
import { nativeMailKeys } from '../../native-mail-cache'
import { replyEmailContext } from '../../codex-reply'
import type { NativeBody, NativeConversation } from '../contracts'
import { addresses, messageText, when } from '../formatting'
import { useCachedRemote } from '../queries'
import { useNativeMailServices } from '../runtime'

/** Uses the same account-scoped cache as the reader; every message opens automatically. */
export function useReplyConversation(
  accountId: string,
  sourceId?: string,
  initialSource?: NativeBody,
) {
  const { gmail } = useNativeMailServices()
  const original = useCachedRemote<NativeBody>(
    nativeMailKeys.message('gmail', accountId, sourceId ?? ''),
    () => gmail.message(accountId, sourceId!),
    !!sourceId,
  )
  const source = original.value ?? initialSource
  const conversation = useCachedRemote<NativeConversation>(
    nativeMailKeys.conversation(accountId, sourceId ?? ''),
    () => gmail.conversation(accountId, sourceId!),
    !!sourceId,
  )
  const timeline = conversationTimeline(conversation.value?.messages ?? [], source)
  const messages = source ? [...timeline.before, source, ...timeline.after] : []
  const bodies = useQueries({
    queries: messages.map((message) => ({
      queryKey: nativeMailKeys.message('gmail', accountId, message.id),
      queryFn: () => gmail.message(accountId, message.id),
      ...(message.id === source?.id ? { initialData: source } : {}),
    })),
  })
  const pending =
    !!sourceId &&
    ((!source && !original.error) ||
      (!conversation.value && !conversation.error) ||
      bodies.some((body) => body.isPending))
  const incomplete =
    !!conversation.value?.truncated ||
    original.error ||
    conversation.error ||
    bodies.some((body) => body.isError)
  const history = bodies.flatMap((body, index) =>
    body.data && messages[index].id !== source?.id
      ? [
          {
            from: addresses(body.data.from),
            date: when(body.data.receivedAt),
            text: messageText(body.data),
          },
        ]
      : [],
  )
  return {
    sourceId,
    original,
    messages: messages.map((message, index) => ({ message, body: bodies[index] })),
    pending,
    incomplete,
    conversation,
    context: source
      ? replyEmailContext(
          {
            subject: source.subject ?? '',
            from: addresses(source.from),
            text: messageText(source),
          },
          history,
          incomplete,
        )
      : undefined,
  }
}
