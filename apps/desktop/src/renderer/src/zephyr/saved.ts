import type { Query, QueryClient } from '@tanstack/react-query'
import { openDB } from 'idb'

/**
 * Raise this whenever what is kept changes shape (see contracts.ts), so that screens never get
 * data from an older inlark that they can't show.
 */
const version = 1
const day = 86_400_000
/** Older than this, it says more about the past than about the tests. */
const maxAge = 30 * day
/** Opened tests and cycles that are kept. Lists are few, so all of them are. */
const maxOpened = 200
const lists = ['projects', 'mine', 'recent', 'cycles', 'library']
const opened = ['cycle', 'case', 'test']
const saveDelay = 1_500
/** A disk that doesn't answer must not keep Zephyr closed. */
const patience = 1_500

export type SavedQuery = {
  version: number
  /** The Jira site and account it was read for. */
  owner: string
  key: readonly unknown[]
  data: unknown
  updatedAt: number
}

export interface SavedStorage {
  all(): Promise<[string, SavedQuery][]>
  put(id: string, value: SavedQuery): Promise<unknown>
  remove(id: string): Promise<unknown>
  clear(): Promise<unknown>
}

/** The same kind of store as mail has, apart from it so that either can be cleared alone. */
function browserStorage(): SavedStorage {
  const database = openDB('inlark-zephyr', 1, {
    upgrade(db) {
      db.createObjectStore('queries')
    },
  })
  database.catch(() => undefined)
  return {
    all: async () => {
      const store = (await database).transaction('queries').store
      const [ids, values] = await Promise.all([store.getAllKeys(), store.getAll()])
      return ids.map((id, index) => [String(id), values[index]])
    },
    put: async (id, value) => (await database).put('queries', value, id),
    remove: async (id) => (await database).delete('queries', id),
    clear: async () => (await database).clear('queries'),
  }
}

const isKept = ({ queryKey }: { queryKey: readonly unknown[] }) =>
  lists.includes(String(queryKey[0])) || opened.includes(String(queryKey[0]))

/** Keeps what was last read from Zephyr on this computer, so opening the tab never waits for it. */
export class SavedZephyr {
  private owner = ''
  private opening?: Promise<void>
  private changed = new Set<string>()
  private timer?: ReturnType<typeof setTimeout>
  /** One at a time and in order, so nothing is written after it was cleared. */
  private work: Promise<unknown> = Promise.resolve()

  constructor(
    private client: QueryClient,
    private storage?: SavedStorage,
  ) {
    client.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated' || event.action.type !== 'success' || !isKept(event.query))
        return
      this.changed.add(event.query.queryHash)
      this.timer ??= setTimeout(() => void this.flush(), saveDelay)
    })
  }

  private enqueue(work: (storage: SavedStorage) => Promise<unknown>) {
    // Zephyr works without a saved copy when the store is blocked, full or damaged.
    this.work = this.work.then(() => work((this.storage ??= browserStorage()))).catch(() => {})
    return this.work
  }

  holds = (owner: string) => this.owner === owner

  /** Brings back what was saved for this account, and removes what belongs to any other. */
  open(owner: string): Promise<void> {
    if (this.opening && this.owner === owner) return this.opening
    if (this.owner) void this.clear()
    this.owner = owner
    const reading = this.enqueue((storage) => this.restore(storage, owner))
    let timer: ReturnType<typeof setTimeout>
    const waited = new Promise<void>((resolve) => (timer = setTimeout(resolve, patience)))
    return (this.opening = Promise.race([reading, waited]).then(() => clearTimeout(timer)))
  }

  private async restore(storage: SavedStorage, owner: string) {
    const usable: [string, SavedQuery][] = []
    const old: string[] = []
    for (const [id, saved] of await storage.all()) {
      const good =
        saved?.version === version &&
        saved.owner === owner &&
        Array.isArray(saved.key) &&
        saved.data !== undefined &&
        Date.now() - saved.updatedAt < maxAge
      if (good) usable.push([id, saved])
      else old.push(id)
    }
    usable.sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
    let count = 0
    for (const [id, saved] of usable) {
      if (opened.includes(String(saved.key[0])) && ++count > maxOpened) old.push(id)
      // Cleared or switched while reading, or read from Zephyr since.
      else if (
        this.owner === owner &&
        (this.client.getQueryState(saved.key)?.dataUpdatedAt ?? 0) < saved.updatedAt
      )
        // It keeps its age, so it is shown at once and renewed as soon as it is due.
        this.client.setQueryData(saved.key, saved.data, { updatedAt: saved.updatedAt })
    }
    // What was just read back needs no saving.
    if (this.owner === owner) for (const [id] of usable) this.changed.delete(id)
    await Promise.all(old.map((id) => storage.remove(id)))
  }

  /** Writes what changed since the last time. */
  flush() {
    clearTimeout(this.timer)
    this.timer = undefined
    const { owner } = this
    const queries = [...this.changed]
      .map((hash) => this.client.getQueryCache().get(hash))
      .filter((query): query is Query => query?.state.data !== undefined)
    this.changed.clear()
    if (!owner || !queries.length) return this.work
    const values = queries.map((query): [string, SavedQuery] => [
      query.queryHash,
      {
        version,
        owner,
        key: query.queryKey,
        data: query.state.data,
        updatedAt: query.state.dataUpdatedAt,
      },
    ])
    return this.enqueue((storage) =>
      Promise.all(values.map(([id, value]) => storage.put(id, value))),
    )
  }

  /** Forgets everything, here and on disk. */
  clear() {
    this.owner = ''
    this.opening = undefined
    this.changed.clear()
    clearTimeout(this.timer)
    this.timer = undefined
    this.client.removeQueries({ predicate: (query) => query.queryKey[0] !== 'key' })
    return this.enqueue((storage) => storage.clear())
  }
}
