import { QueryClient, dehydrate, hydrate, type DehydratedState } from '@tanstack/react-query'
import { openDB } from 'idb'

export const revenueRefreshInterval = 5 * 60_000
const maxAge = 24 * 60 * 60_000
const maxEntries = 100
const maxBytes = 5_000_000
type Snapshot = { version: 1; connection: string; state: DehydratedState }
export interface RevenueCacheStorage {
  read(): Promise<unknown>
  write(snapshot: Snapshot): Promise<unknown>
  remove(): Promise<unknown>
}

function browserStorage(): RevenueCacheStorage {
  const db = openDB('inlark-revenuecat', 1, {
    upgrade(database) {
      database.createObjectStore('cache')
    },
  })
  return {
    read: async () => (await db).get('cache', 'summary'),
    write: async (snapshot) => (await db).put('cache', snapshot, 'summary'),
    remove: async () => (await db).delete('cache', 'summary'),
  }
}

/** A connection-local cache. Credentials and customer lookups are never written to disk. */
export class RevenueCache {
  connection: string = crypto.randomUUID()
  readonly client = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: revenueRefreshInterval,
        gcTime: 30 * 60_000,
        retry: false,
        networkMode: 'always',
        refetchOnWindowFocus: true,
        refetchOnReconnect: true,
      },
    },
  })
  private storage?: RevenueCacheStorage
  private pending?: ReturnType<typeof setTimeout>
  private writes: Promise<unknown> = Promise.resolve()

  constructor(storage?: RevenueCacheStorage) {
    this.storage = storage
    this.client.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated' || !['success', 'error'].includes(event.action.type)) return
      if (!this.persistable(event.query.queryKey)) return
      clearTimeout(this.pending)
      this.pending = setTimeout(() => {
        this.pending = undefined
        void this.save()
      }, 250)
    })
  }

  key(kind: string, ...parts: unknown[]) {
    return ['revenuecat', this.connection, kind, ...parts] as const
  }

  private store() {
    return (this.storage ??= browserStorage())
  }

  private persistable(key: readonly unknown[]) {
    return (
      key[0] === 'revenuecat' &&
      key[1] === this.connection &&
      ['projects', 'overview', 'apps', 'products', 'portfolio'].includes(String(key[2]))
    )
  }

  async restore() {
    const connection = this.connection
    try {
      const snapshot = (await this.store().read()) as Snapshot | undefined
      if (
        connection !== this.connection ||
        snapshot?.version !== 1 ||
        typeof snapshot.connection !== 'string' ||
        !Array.isArray(snapshot.state?.queries)
      )
        return
      this.connection = snapshot.connection
      const queries = snapshot.state.queries
        .filter(
          (query) =>
            Array.isArray(query.queryKey) &&
            this.persistable(query.queryKey) &&
            query.state?.data !== undefined &&
            Date.now() - query.state.dataUpdatedAt < maxAge,
        )
        .slice(0, maxEntries)
      hydrate(this.client, {
        mutations: [],
        queries: queries.map((query) => ({
          ...query,
          state: { ...query.state, isInvalidated: true },
        })),
      })
    } catch {
      // Storage is optional; the connection remains usable if it is blocked or full.
    }
  }

  private enqueue(work: () => Promise<unknown>) {
    this.writes = this.writes.then(work).catch(() => {})
    return this.writes
  }

  private save() {
    const state = dehydrate(this.client, {
      shouldDehydrateMutation: () => false,
      shouldDehydrateQuery: (query) =>
        this.persistable(query.queryKey) &&
        query.state.data !== undefined &&
        Date.now() - query.state.dataUpdatedAt < maxAge,
    })
    state.queries.sort(
      (a, b) =>
        Number(b.queryKey[2] === 'projects') - Number(a.queryKey[2] === 'projects') ||
        b.state.dataUpdatedAt - a.state.dataUpdatedAt,
    )
    state.queries = state.queries.slice(0, maxEntries).map((query) => ({
      ...query,
      state: { ...query.state, error: null, status: 'success', fetchStatus: 'idle' },
    }))
    while (
      state.queries.length &&
      new TextEncoder().encode(JSON.stringify(state)).byteLength > maxBytes
    )
      state.queries.pop()
    const snapshot: Snapshot = { version: 1, connection: this.connection, state }
    return this.enqueue(() => this.store().write(snapshot))
  }

  async flush() {
    if (this.pending) {
      clearTimeout(this.pending)
      this.pending = undefined
      void this.save()
    }
    await this.writes
  }

  async clear() {
    this.connection = crypto.randomUUID()
    clearTimeout(this.pending)
    this.pending = undefined
    await this.client.cancelQueries()
    this.client.clear()
    await this.enqueue(() => this.store().remove())
  }

  async refresh() {
    // Invalidate overview data before the portfolio reads its shared project queries.
    await this.client.invalidateQueries({ refetchType: 'none' })
    await this.client.refetchQueries({ type: 'active' }, { cancelRefetch: false })
  }
}
