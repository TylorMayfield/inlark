import { nativeMailKeys, type NativeMailCache } from '../native-mail-cache'
import type {
  NativeBody,
  NativeGmailClient,
  NativeList,
  NativeMailClient,
  NativeMailProvider,
  NativeMessage,
} from './contracts'
import { inviteFiles, inviteQuery } from './invite-query'
import { pictureQuery, picturesToPreload } from './placed-pictures'
import { mailPreloadCount, validMailPreloadCount } from './preload-count'

/** Providers accept at most 100 summaries per request. */
export async function queryRecentNativeMessages(
  client: Pick<NativeMailClient, 'query' | 'recent'>,
  accountId: string,
  folderId: string,
  limit: number,
  search?: string,
): Promise<NativeList> {
  if (client.recent) return client.recent(accountId, folderId, limit, search)
  let result: NativeList | undefined
  for (let position = 0; position < limit;) {
    const pageSize = Math.min(100, limit - position)
    const page = await (search
      ? client.query(accountId, folderId, position, pageSize, search)
      : client.query(accountId, folderId, position, pageSize))
    result = result ? { ...result, emails: [...result.emails, ...page.emails] } : page
    position += page.emails.length
    if (page.emails.length < pageSize || (page.total != null && position >= page.total)) break
  }
  return result ?? { position: 0, total: 0, emails: [] }
}

const replySubject = /^\s*(?:re|aw|sv|vs|antw|res|fwd?|wg|tr|rv)\s*:/i
/** The list counts only its own folder, so a reply's subject also hints at earlier messages. */
const mayHaveHistory = (message: NativeMessage) =>
  (message.threadSize ?? 0) > 1 || replySubject.test(message.subject ?? '')

/** All pictures loaded ahead together, so a long preload list can't fill memory. */
const maxPictures = 12_000_000

/** Warm mail only: reading via the provider does not mark mail read or load remote images. */
export async function precacheNativeMessages({
  cache,
  client,
  provider,
  accountId,
  messages,
  signal,
  limit = mailPreloadCount(),
  gmail,
}: {
  cache: NativeMailCache
  client: Pick<NativeMailClient, 'message'>
  provider: NativeMailProvider
  accountId: string
  messages: readonly NativeMessage[]
  signal: AbortSignal
  limit?: number
  /** Also readies what appears with the text: earlier messages, invites and small pictures. */
  gmail?: Pick<NativeGmailClient, 'conversation' | 'attachment' | 'identities'>
}) {
  if (!validMailPreloadCount(limit)) return
  const queue = [...new Map(messages.map((message) => [message.id, message])).values()].slice(
    0,
    limit,
  )
  let stopped = false
  const run = async (tasks: (() => Promise<unknown>)[]) => {
    async function worker() {
      while (!signal.aborted && !stopped) {
        const task = tasks.shift()
        if (!task) return
        try {
          await task()
        } catch {
          // Offline, disconnected, or cancelled by a mutation: leave foreground errors to the
          // reader and retry missing mail on the next Inbox update.
          stopped = true
        }
      }
    }
    await Promise.all([worker(), worker()])
  }
  // Read together with its email, whose text would otherwise wait for it.
  const readInvite = async (message: NativeMessage) => {
    if (provider !== 'gmail' || !gmail || signal.aborted) return
    const body = cache.client.getQueryData<NativeBody>(
      nativeMailKeys.message(provider, accountId, message.id),
    )
    if (!inviteFiles(body?.attachments).length) return
    const query = inviteQuery(gmail, accountId, message.id, body!.attachments!)
    // One unreadable invite says nothing about the others, and isn't tried again here.
    if (cache.client.getQueryState(query.queryKey)?.status === 'error') return
    await cache.client.ensureQueryData(query).catch(() => undefined)
  }
  // Reuse even stale saved mail. Opening it performs the normal background refresh;
  // polling the Inbox must not download the same messages every minute.
  await run(
    queue.map((message) => async () => {
      if (cache.changes.isBusy(accountId, message)) return
      await cache.client.ensureQueryData({
        queryKey: nativeMailKeys.message(provider, accountId, message.id),
        queryFn: () => client.message(accountId, message.id),
      })
      await readInvite(message)
    }),
  )
  if (provider !== 'gmail' || !gmail) return
  // Every text comes first, because an email can be read without the rest.
  await run(
    queue.map((message) => async () => {
      if (!mayHaveHistory(message) || cache.changes.isBusy(accountId, message)) return
      await cache.client.ensureQueryData({
        queryKey: nativeMailKeys.conversation(accountId, message.id),
        queryFn: () => gmail.conversation(accountId, message.id),
      })
    }),
  )
  let room = maxPictures
  await run(
    queue.map((message) => async () => {
      const body = cache.client.getQueryData<NativeBody>(
        nativeMailKeys.message(provider, accountId, message.id),
      )
      for (const file of body ? picturesToPreload(body) : []) {
        room -= file.size ?? 0
        if (signal.aborted || room < 0) return
        const query = pictureQuery(gmail, accountId, message.id, file)
        if (cache.client.getQueryState(query.queryKey)?.status === 'error') continue
        await cache.client.ensureQueryData(query).catch(() => undefined)
      }
    }),
  )
}
