import { openDB } from 'idb'
import { QueryClient, dehydrate, hydrate, type DehydratedState } from '@tanstack/react-query'
import { MailActivity } from './mail-activity'
import {
  NativeMailChanges,
  projectNativeChange,
  type NativeMessageChange,
} from './native-mail-changes'
import type { NativeBody, NativeConversation, NativeFolder, NativeList } from './jmap-native'
import { defaultMailPreloadCount, mailPreloadCount } from './native-mail/preload-count'

type Provider = 'gmail' | 'jmap'
export const nativeMailScope = (provider: Provider, accountId: string) =>
  ['native-mail', provider, accountId] as const
export const nativeMailKeys = {
  folders: (provider: Provider, accountId: string) =>
    [...nativeMailScope(provider, accountId), 'folders'] as const,
  list: (
    provider: Provider,
    accountId: string,
    folderId: string,
    page: number,
    pageSize: number,
    search: string,
  ) => [...nativeMailScope(provider, accountId), 'list', folderId, page, pageSize, search] as const,
  message: (provider: Provider, accountId: string, emailId: string) =>
    [...nativeMailScope(provider, accountId), 'message', emailId] as const,
  conversation: (accountId: string, emailId: string) =>
    [...nativeMailScope('gmail', accountId), 'conversation', emailId] as const,
  identities: (provider: Provider, accountId: string) =>
    [...nativeMailScope(provider, accountId), 'identities'] as const,
}

/** Conversations one mailbox page shows. */
export const nativeMailPageSize = 30
/**
 * Rows fetched past a page. Archiving or trashing hides rows at once, and these fill the gap
 * straight away instead of leaving it empty until the provider confirms and the page reloads.
 */
export const nativeMailPageReserve = nativeMailPageSize
/** The one Inbox query that Home, preloading and the first Inbox page share. */
export const nativeInboxWindow = (preloadCount: number) =>
  Math.max(nativeMailPageSize + nativeMailPageReserve, preloadCount)

export const nativeMailRefreshInterval = 60_000
const maxAge = 7 * 86400_000
const maxQueries = 80
const queryLimit = () => maxQueries + Math.max(0, mailPreloadCount() - defaultMailPreloadCount)
const maxBytes = 25_000_000
type Snapshot = { version: 1; state: DehydratedState }
export interface NativeMailStorage {
  read(accountId: string): Promise<unknown>
  write(accountId: string, snapshot: Snapshot): Promise<unknown>
  remove(accountId: string): Promise<unknown>
}

function browserStorage(): NativeMailStorage {
  // Separate from the sample/Electron cache, and opened only for a real native workspace.
  const database = openDB('inlark-native-mail', 1, {
    upgrade(db) {
      db.createObjectStore('accounts')
    },
  })
  return {
    read: async (id) => (await database).get('accounts', id),
    write: async (id, value) => (await database).put('accounts', value, id),
    remove: async (id) => (await database).delete('accounts', id),
  }
}

function persistable(key: readonly unknown[], accountId: string): boolean {
  return (
    key[0] === 'native-mail' &&
    key[1] === 'gmail' &&
    key[2] === accountId &&
    ['folders', 'list', 'message', 'conversation', 'identities'].includes(String(key[3]))
  )
}

export class NativeMailCache {
  readonly changes = new NativeMailChanges()
  readonly activity = new MailActivity()
  readonly client = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: nativeMailRefreshInterval,
        gcTime: 30 * 60_000,
        retry: false,
        networkMode: 'always',
        refetchOnWindowFocus: true,
        refetchOnReconnect: true,
      },
    },
  })
  private storage?: NativeMailStorage
  private pending = new Map<string, ReturnType<typeof setTimeout>>()
  private writes = new Map<string, Promise<unknown>>()
  private generations = new Map<string, number>()

  constructor(storage?: NativeMailStorage) {
    this.storage = storage
    this.client.getQueryCache().subscribe((event) => {
      if (
        event.type !== 'updated' ||
        !['success', 'error'].includes(event.action.type) ||
        event.query.queryKey[1] !== 'gmail'
      )
        return
      const accountId = String(event.query.queryKey[2])
      const timer = this.pending.get(accountId)
      if (timer) clearTimeout(timer)
      this.pending.set(
        accountId,
        setTimeout(() => {
          this.pending.delete(accountId)
          void this.save(accountId)
        }, 250),
      )
    })
  }

  private store() {
    return (this.storage ??= browserStorage())
  }

  async restore(provider: Provider, accountIds: string[]) {
    // JMAP account IDs are only unique within a server; retain them in memory for this session.
    if (provider !== 'gmail') return
    await Promise.all(
      accountIds.map(async (accountId) => {
        const generation = this.generations.get(accountId)
        try {
          const snapshot = (await this.store().read(accountId)) as Snapshot | undefined
          if (
            !snapshot ||
            snapshot.version !== 1 ||
            !Array.isArray(snapshot.state?.queries) ||
            generation !== this.generations.get(accountId)
          )
            return
          const queries = snapshot.state.queries.filter(
            (query) =>
              Array.isArray(query.queryKey) &&
              persistable(query.queryKey, accountId) &&
              query.state?.data !== undefined &&
              Date.now() - query.state.dataUpdatedAt < maxAge,
          )
          // A restored mailbox is immediately readable, but always checked in the background.
          hydrate(this.client, {
            mutations: [],
            queries: queries.slice(0, queryLimit()).map((query) => ({
              ...query,
              state: { ...query.state, isInvalidated: true },
            })),
          })
        } catch {
          // Mail must still open if IndexedDB is blocked, full, or damaged.
        }
      }),
    )
  }

  private snapshot(accountId: string): Snapshot {
    const state = dehydrate(this.client, {
      shouldDehydrateMutation: () => false,
      shouldDehydrateQuery: (query) =>
        persistable(query.queryKey, accountId) &&
        query.state.data !== undefined &&
        Date.now() - query.state.dataUpdatedAt < maxAge,
    })
    const folders = this.client.getQueryData<NativeFolder[]>(
      nativeMailKeys.folders('gmail', accountId),
    )
    const inboxId = folders?.find((folder) => folder.role === 'inbox')?.id
    const preloadCount = mailPreloadCount()
    const inboxPages = this.client.getQueryCache().findAll({
      queryKey: nativeMailScope('gmail', accountId),
      predicate: ({ queryKey: key, state }) =>
        key[3] === 'list' && key[4] === inboxId && key[5] === 0 && key[7] === '' && !!state.data,
    })
    // Prefer the current shared Inbox window over pages kept from other window sizes.
    inboxPages.sort(
      (a, b) =>
        Number(b.queryKey[6] === nativeInboxWindow(preloadCount)) -
          Number(a.queryKey[6] === nativeInboxWindow(preloadCount)) ||
        b.state.dataUpdatedAt - a.state.dataUpdatedAt,
    )
    const recentInbox = inboxPages[0]?.state.data as NativeList | undefined
    const recentIds = new Set(recentInbox?.emails.slice(0, preloadCount).map((mail) => mail.id))
    const priority = (key: readonly unknown[]) => {
      // Folder metadata unlocks every cached view; the first Inbox page unlocks startup.
      if (key[3] === 'folders') return 0
      if (key[3] === 'list') {
        if (key[4] === inboxId && key[5] === 0 && key[7] === '') return 1
        return 3
      }
      if (key[3] === 'message' && recentIds.has(String(key[4]))) return 2
      return 4
    }
    state.queries.sort(
      (a, b) =>
        priority(a.queryKey) - priority(b.queryKey) ||
        b.state.dataUpdatedAt - a.state.dataUpdatedAt,
    )
    state.queries = state.queries.slice(0, queryLimit()).map((query) => ({
      ...query,
      // A failed refresh must not make the last good messages disappear after restart.
      state: { ...query.state, error: null, status: 'success', fetchStatus: 'idle' },
    }))
    while (JSON.stringify(state).length > maxBytes && state.queries.length) state.queries.pop()
    return { version: 1, state }
  }

  private enqueue(accountId: string, work: () => Promise<unknown>) {
    const next = (this.writes.get(accountId) ?? Promise.resolve()).then(work).catch(() => {})
    this.writes.set(accountId, next)
    return next
  }

  private save(accountId: string) {
    const snapshot = this.snapshot(accountId)
    return this.enqueue(accountId, () => this.store().write(accountId, snapshot))
  }

  async flush() {
    for (const [accountId, timer] of this.pending) {
      clearTimeout(timer)
      this.pending.delete(accountId)
      void this.save(accountId)
    }
    await Promise.all(this.writes.values())
  }

  async remove(provider: Provider, accountIds: string[]) {
    for (const accountId of accountIds) {
      this.generations.set(accountId, (this.generations.get(accountId) ?? 0) + 1)
      await this.client.cancelQueries({ queryKey: nativeMailScope(provider, accountId) })
      this.client.removeQueries({ queryKey: nativeMailScope(provider, accountId) })
      const timer = this.pending.get(accountId)
      if (timer) clearTimeout(timer)
      this.pending.delete(accountId)
      if (provider === 'gmail') await this.enqueue(accountId, () => this.store().remove(accountId))
    }
  }
}

export async function updateNativeMessage(
  cache: NativeMailCache,
  accountId: string,
  emailId: string,
  change: NativeMessageChange,
  conversation?: { threadId: string; folderId: string },
) {
  const scope = nativeMailScope('gmail', accountId)
  // Discard older in-flight replies before publishing the confirmed server mutation.
  await cache.client.cancelQueries({ queryKey: scope })
  for (const query of cache.client.getQueryCache().findAll({ queryKey: scope })) {
    if (conversation && ('read' in change || 'starred' in change)) {
      const body =
        query.queryKey[3] === 'message' ? (query.state.data as NativeBody | undefined) : undefined
      const history =
        query.queryKey[3] === 'conversation'
          ? (query.state.data as NativeConversation | undefined)
          : undefined
      if (
        (body?.threadId === conversation.threadId && body.id !== emailId) ||
        history?.messages.some((message) => message.threadId === conversation.threadId)
      ) {
        // History uses All Mail IDs, which cannot prove membership in the
        // source folder. Drop affected flags rather than guess which copies
        // changed. Active queries refresh after the mutation; failed refreshes
        // cannot make an old flag look like a confirmed new state.
        query.reset()
        continue
      }
    }
    if (['message', 'conversation', 'list'].includes(String(query.queryKey[3])))
      cache.client.setQueryData(query.queryKey, (data: unknown) =>
        projectNativeChange(query.queryKey, data, { accountId, emailId, change, conversation }),
      )
  }
  await cache.client.invalidateQueries({ queryKey: scope, refetchType: 'none' })
}
