import { QueryClient, dehydrate, hydrate, type DehydratedState } from '@tanstack/react-query'
import { openDB } from 'idb'

export const repositoryFreshness = {
  status: 4_000,
  tasks: 1_000,
  runs: 2_000,
  environment: 60_000,
  flows: 30_000,
  screens: 30_000,
  scan: 30_000,
  maestro: 60_000,
  dependencies: 60_000,
  'qa-summary': 10_000,
  'qa-full': 10_000,
} as const
export type RepositoryResource = keyof typeof repositoryFreshness
type Snapshot = { version: 1; state: DehydratedState }
export interface RepositoryCacheStorage {
  read(): Promise<unknown>
  write(snapshot: Snapshot): Promise<unknown>
}

export function repositoryCacheStorage(): RepositoryCacheStorage {
  let database: ReturnType<typeof openDB> | undefined
  const store = () =>
    (database ??= openDB('inlark-code', 1, {
      upgrade(db) {
        db.createObjectStore('cache')
      },
    }))
  return {
    read: async () => (await store()).get('cache', 'metadata'),
    write: async (snapshot) => (await store()).put('cache', snapshot, 'metadata'),
  }
}

const maxAge = 24 * 60 * 60_000
const maxEntries = 128
const maxBytes = 8_000_000
const persistable = (key: readonly unknown[]) =>
  key[0] === 'repository' &&
  typeof key[1] === 'string' &&
  ['environment', 'flows', 'screens', 'dependencies'].includes(String(key[2]))

/** Shared across Code views. File contents, task conversations and device state stay in memory. */
export class RepositoryCache {
  readonly client = new QueryClient({
    defaultOptions: {
      queries: {
        gcTime: 30 * 60_000,
        retry: false,
        networkMode: 'always',
        refetchOnWindowFocus: false,
      },
    },
  })
  private pending?: ReturnType<typeof setTimeout>
  private writes: Promise<unknown> = Promise.resolve()
  private generations = new Map<string, number>()
  private backgroundRunning = 0
  private backgroundQueue: (() => void)[] = []

  constructor(private storage?: RepositoryCacheStorage) {
    this.client.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated' || event.action.type !== 'success') return
      const queries = this.client.getQueryCache().getAll()
      if (queries.length > maxEntries) {
        const oldest = queries
          .filter((query) => !query.getObserversCount() && query.state.fetchStatus === 'idle')
          .sort((a, b) => a.state.dataUpdatedAt - b.state.dataUpdatedAt)
        for (const query of oldest.slice(0, queries.length - maxEntries))
          this.client.getQueryCache().remove(query)
      }
      if (!this.storage || !persistable(event.query.queryKey)) return
      clearTimeout(this.pending)
      this.pending = setTimeout(() => {
        this.pending = undefined
        void this.save()
      }, 500)
    })
  }

  key(repositoryId: string, resource?: RepositoryResource) {
    return resource
      ? (['repository', repositoryId, resource] as const)
      : (['repository', repositoryId] as const)
  }

  peek<T>(repositoryId: string, resource: RepositoryResource) {
    return this.client.getQueryData<T>(this.key(repositoryId, resource))
  }

  read<T>(repositoryId: string, resource: RepositoryResource, load: () => Promise<T>) {
    return this.client.fetchQuery({
      queryKey: this.key(repositoryId, resource),
      queryFn: load,
      staleTime: repositoryFreshness[resource],
    })
  }

  write<T>(repositoryId: string, resource: RepositoryResource, value: T) {
    this.client.setQueryData(this.key(repositoryId, resource), value)
  }

  generation(repositoryId: string) {
    return this.generations.get(repositoryId) ?? 0
  }

  async background<T>(work: () => Promise<T>, active: () => boolean) {
    if (!active()) return
    if (this.backgroundRunning < 2) this.backgroundRunning++
    else await new Promise<void>((resolve) => this.backgroundQueue.push(resolve))
    try {
      if (active()) return await work()
    } finally {
      const next = this.backgroundQueue.shift()
      // Transfer the reserved slot directly to the next waiter.
      if (next) next()
      else this.backgroundRunning--
    }
  }

  async invalidate(repositoryId: string, resource?: RepositoryResource) {
    const generation = this.generation(repositoryId) + 1
    this.generations.set(repositoryId, generation)
    const queryKey = this.key(repositoryId, resource)
    // Native commands cannot always be aborted; cancelled replies must not overwrite mutations.
    await this.client.cancelQueries({ queryKey })
    await this.client.invalidateQueries({ queryKey, refetchType: 'none' })
    return generation
  }

  async restore() {
    if (!this.storage) return
    const generations = new Map(this.generations)
    try {
      const snapshot = (await this.storage.read()) as Snapshot | undefined
      if (snapshot?.version !== 1 || !Array.isArray(snapshot.state?.queries)) return
      hydrate(this.client, {
        mutations: [],
        queries: snapshot.state.queries
          .filter(
            (query) =>
              Array.isArray(query.queryKey) &&
              persistable(query.queryKey) &&
              generations.get(String(query.queryKey[1])) ===
                this.generations.get(String(query.queryKey[1])) &&
              query.state?.data !== undefined &&
              Date.now() - query.state.dataUpdatedAt < maxAge,
          )
          .slice(0, maxEntries)
          .map((query) => ({ ...query, state: { ...query.state, isInvalidated: true } })),
      })
    } catch {
      // An unavailable cache must never prevent Code or mail from opening.
    }
  }

  private save() {
    const state = dehydrate(this.client, {
      shouldDehydrateMutation: () => false,
      shouldDehydrateQuery: (query) =>
        persistable(query.queryKey) &&
        query.state.data !== undefined &&
        Date.now() - query.state.dataUpdatedAt < maxAge,
    })
    state.queries.sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)
    state.queries = state.queries.slice(0, maxEntries).map((query) => ({
      ...query,
      state: { ...query.state, error: null, status: 'success', fetchStatus: 'idle' },
    }))
    while (
      state.queries.length &&
      new TextEncoder().encode(JSON.stringify(state)).length > maxBytes
    )
      state.queries.pop()
    const snapshot: Snapshot = { version: 1, state }
    this.writes = this.writes.then(() => this.storage?.write(snapshot)).catch(() => {})
    return this.writes
  }

  async flush() {
    if (this.pending) {
      clearTimeout(this.pending)
      this.pending = undefined
      void this.save()
    }
    await this.writes
  }
}
