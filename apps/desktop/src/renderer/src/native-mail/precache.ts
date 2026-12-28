import { nativeMailKeys, type NativeMailCache } from '../native-mail-cache'
import type { NativeList, NativeMailClient, NativeMailProvider, NativeMessage } from './contracts'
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

/** Warm bodies only: reading via the provider does not mark mail read or load remote images. */
export async function precacheNativeMessages({
  cache,
  client,
  provider,
  accountId,
  messages,
  signal,
  limit = mailPreloadCount(),
}: {
  cache: NativeMailCache
  client: Pick<NativeMailClient, 'message'>
  provider: NativeMailProvider
  accountId: string
  messages: readonly NativeMessage[]
  signal: AbortSignal
  limit?: number
}) {
  if (!validMailPreloadCount(limit)) return
  const queue = [...new Map(messages.map((message) => [message.id, message])).values()].slice(
    0,
    limit,
  )
  let stopped = false
  async function worker() {
    while (!signal.aborted && !stopped) {
      const message = queue.shift()
      if (!message) return
      if (cache.changes.isBusy(accountId, message)) continue
      try {
        // Reuse even stale saved bodies. Opening mail performs the normal background refresh;
        // polling the Inbox must not download the same bodies every minute.
        await cache.client.ensureQueryData({
          queryKey: nativeMailKeys.message(provider, accountId, message.id),
          queryFn: () => client.message(accountId, message.id),
        })
      } catch {
        // Offline, disconnected, or cancelled by a mutation: leave foreground errors to the
        // reader and retry missing bodies on the next Inbox update.
        stopped = true
      }
    }
  }
  await Promise.all([worker(), worker()])
}
