import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  InfiniteQueryObserver,
  QueryObserver,
} from '../apps/desktop/node_modules/@tanstack/react-query'
import {
  RevenueCache,
  type RevenueCacheStorage,
} from '../apps/desktop/src/renderer/src/revenuecat/cache'
import { loadCachedRevenuePortfolio } from '../apps/desktop/src/renderer/src/revenuecat/portfolio'
import { revenuePageOptions } from '../apps/desktop/src/renderer/src/revenuecat/useRevenuePage'
import type {
  RevenueOverview,
  RevenuePage,
  RevenueProject,
} from '../apps/desktop/src/renderer/src/revenuecat/contracts'

const overview: RevenueOverview = {
  currency: 'USD',
  metrics: [{ id: 'mrr', name: 'MRR', description: '', period: 'P28D', unit: '$', value: 12 }],
}
const projects = [
  { id: 'one', name: 'One' },
  { id: 'two', name: 'Two' },
]
const caches: RevenueCache[] = []
function storage() {
  let saved: unknown
  const store: RevenueCacheStorage = {
    read: vi.fn(async () => structuredClone(saved)),
    write: vi.fn(async (snapshot) => {
      saved = structuredClone(snapshot)
    }),
    remove: vi.fn(async () => {
      saved = undefined
    }),
  }
  return { store, value: () => saved }
}
function cache(store = storage().store) {
  const saved = new RevenueCache(store)
  caches.push(saved)
  return saved
}
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
afterEach(async () => {
  for (const saved of caches.splice(0)) {
    await saved.flush()
    saved.client.clear()
  }
})

describe('RevenueCat cache', () => {
  it('restores summaries before fetching and revalidates them without blanking the view', async () => {
    const disk = storage()
    const saved = cache(disk.store)
    const key = saved.key('overview', 'one')
    saved.client.setQueryData(key, overview)
    saved.client.setQueryData(saved.key('projects'), {
      pages: [{ items: projects, nextCursor: null }],
      pageParams: [undefined],
    })
    await saved.flush()
    const restarted = cache(disk.store)
    await restarted.restore()
    expect(restarted.connection).toBe(saved.connection)
    expect(restarted.client.getQueryData(key)).toEqual(overview)
    expect(restarted.client.getQueryState(key)?.isInvalidated).toBe(true)
    const response = deferred<RevenueOverview>()
    const observer = new QueryObserver(restarted.client, {
      queryKey: key,
      queryFn: () => response.promise,
    })
    const unsubscribe = observer.subscribe(() => {})
    try {
      expect(observer.getCurrentResult().data).toEqual(overview)
      expect(observer.getCurrentResult().isFetching).toBe(true)
      const updated = { ...overview, metrics: [] }
      response.resolve(updated)
      await vi.waitFor(() => expect(observer.getCurrentResult().data).toEqual(updated))
    } finally {
      unsubscribe()
    }
  })

  it('reuses fresh data across visits and deduplicates a portfolio request with an individual project', async () => {
    const saved = cache()
    const response = deferred<RevenueOverview>()
    const load = vi.fn(() => response.promise)
    const portfolio = loadCachedRevenuePortfolio(saved, [projects[0]], load)
    const options = { queryKey: saved.key('overview', 'one'), queryFn: load }
    const individual = saved.client.fetchQuery(options)
    expect(load).toHaveBeenCalledTimes(1)
    response.resolve(overview)
    expect((await portfolio)[0].overview).toEqual(await individual)
    expect(await saved.client.fetchQuery(options)).toEqual(overview)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('refreshes saved portfolio metrics even when individual entries are still fresh', async () => {
    const saved = cache()
    saved.client.setQueryData(saved.key('overview', 'one'), overview)
    const updated = { ...overview, metrics: [] }
    const fetch = vi.fn(async () => updated)
    expect((await loadCachedRevenuePortfolio(saved, [projects[0]], fetch))[0].overview).toEqual(
      updated,
    )
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('preserves last good project figures on refresh failures and after restart', async () => {
    const disk = storage()
    const saved = cache(disk.store)
    saved.client.setQueryData(saved.key('overview', 'one'), overview)
    const rows = await loadCachedRevenuePortfolio(saved, projects, async () => {
      throw new Error('Offline')
    })
    expect(rows[0]).toEqual({ project: projects[0], overview, error: 'Offline' })
    expect(rows[1]).toMatchObject({ project: projects[1], error: 'Offline' })
    expect(rows[1].overview).toBeUndefined()
    await saved.flush()
    const restarted = cache(disk.store)
    await restarted.restore()
    expect(restarted.client.getQueryData(restarted.key('overview', 'one'))).toEqual(overview)
    expect(restarted.client.getQueryState(restarted.key('overview', 'one'))?.status).toBe('success')
  })

  it('retains a paginated list and its continuation when a background refresh fails', async () => {
    const saved = cache()
    let offline = false
    const load = vi.fn(async (cursor?: string): Promise<RevenuePage<RevenueProject>> => {
      if (offline) throw new Error('Offline')
      return cursor
        ? { items: [projects[1]], nextCursor: 'third' }
        : { items: [projects[0]], nextCursor: 'second' }
    })
    const observer = new InfiniteQueryObserver(saved.client, {
      queryKey: saved.key('apps', 'one'),
      queryFn: ({ pageParam }) => load(pageParam),
      initialPageParam: undefined as string | undefined,
      getNextPageParam: (page) => page.nextCursor ?? undefined,
    })
    const unsubscribe = observer.subscribe(() => {})
    try {
      await observer.refetch()
      await observer.fetchNextPage()
      const data = observer.getCurrentResult().data
      expect(data?.pages.flatMap((page) => page.items)).toEqual(projects)
      offline = true
      await observer.refetch()
      expect(observer.getCurrentResult().data).toBe(data)
      expect(observer.getCurrentResult().hasNextPage).toBe(true)
      expect(observer.getCurrentResult().isError).toBe(true)
    } finally {
      unsubscribe()
    }
  })

  it('cancels an old paginated search refresh before its cursor can reach the new search', async () => {
    const saved = cache()
    const oldKey = saved.key('customers', 'one', 'old-search')
    const oldPages = {
      pages: [
        { items: [projects[0]], nextCursor: 'old-cursor' },
        { items: [projects[1]], nextCursor: null },
      ],
      pageParams: [undefined, 'old-cursor'],
    }
    saved.client.setQueryData(oldKey, oldPages, { updatedAt: Date.now() - 6 * 60_000 })
    const firstPage = deferred<RevenuePage<RevenueProject>>()
    const oldLoad = vi.fn((_cursor?: string) => firstPage.promise)
    const options = revenuePageOptions(oldKey, oldLoad)
    const oldRequest = saved.client.fetchInfiniteQuery(options).catch(() => {})
    const observer = new InfiniteQueryObserver(saved.client, options)
    const unsubscribe = observer.subscribe(() => {})
    const newLoad = vi.fn(async (_cursor?: string) => ({
      items: [{ id: 'new', name: 'New search' }],
      nextCursor: null,
    }))
    const newKey = saved.key('customers', 'one', 'new-search')
    try {
      observer.setOptions(revenuePageOptions(newKey, newLoad))
      firstPage.resolve({ items: [projects[0]], nextCursor: 'old-cursor' })
      await oldRequest
      await vi.waitFor(() =>
        expect(observer.getCurrentResult().data?.pages[0].items[0].id).toBe('new'),
      )
      expect(oldLoad.mock.calls).toEqual([[undefined]])
      expect(newLoad.mock.calls).toEqual([[undefined]])
      expect(saved.client.getQueryData(oldKey)).toEqual(oldPages)
    } finally {
      unsubscribe()
    }
  })

  it('keeps customer searches and subscriptions in memory only, separate from other projects and connections', async () => {
    const disk = storage()
    const saved = cache(disk.store)
    saved.client.setQueryData(saved.key('overview', 'one'), overview)
    const privateKey = saved.key('customers', 'one', 'person@example.com')
    saved.client.setQueryData(privateKey, { items: [{ id: 'private-person' }] })
    saved.client.setQueryData(
      saved.key('subscriptions', 'one', 'private-person'),
      'private billing',
    )
    saved.client.setQueryData(saved.key('credentials'), 'dk_secret')
    expect(
      saved.client.getQueryData(saved.key('customers', 'two', 'person@example.com')),
    ).toBeUndefined()
    expect(cache().client.getQueryData(privateKey)).toBeUndefined()
    await saved.flush()
    expect(JSON.stringify(disk.value())).not.toMatch(
      /private-person|person@example|private billing|dk_secret/,
    )
    const restarted = cache(disk.store)
    await restarted.restore()
    expect(restarted.client.getQueryCache().getAll()).toHaveLength(1)
  })

  it('clears old keys and ignores late replies when credentials change or disconnect', async () => {
    const disk = storage()
    const saved = cache(disk.store)
    const oldKey = saved.key('overview', 'one')
    saved.client.setQueryData(oldKey, overview)
    await saved.flush()
    await saved.client.invalidateQueries({ refetchType: 'none' })
    const response = deferred<RevenueOverview>()
    const request = saved.client
      .fetchQuery({ queryKey: oldKey, queryFn: () => response.promise })
      .catch(() => {})
    await saved.clear()
    response.resolve(overview)
    await request
    await saved.flush()
    expect(saved.key('overview', 'one')).not.toEqual(oldKey)
    expect(saved.client.getQueryData(oldKey)).toBeUndefined()
    expect(disk.value()).toBeUndefined()
  })

  it('does not restore an old snapshot after a slow disk read outlives disconnect', async () => {
    const disk = storage()
    const saved = cache(disk.store)
    saved.client.setQueryData(saved.key('overview', 'one'), overview)
    await saved.flush()
    const snapshot = disk.value()
    const response = deferred<unknown>()
    disk.store.read = () => response.promise
    const restarted = cache(disk.store)
    const restoring = restarted.restore()
    await restarted.clear()
    response.resolve(snapshot)
    await restoring
    expect(restarted.client.getQueryCache().getAll()).toHaveLength(0)
  })

  it('bounds saved history, prioritizes the directory, and expires summaries after a day', async () => {
    const disk = storage()
    const saved = cache(disk.store)
    saved.client.setQueryData(saved.key('projects'), projects, { updatedAt: Date.now() - 60_000 })
    saved.client.setQueryData(saved.key('overview', 'expired'), overview, {
      updatedAt: Date.now() - 25 * 60 * 60_000,
    })
    for (let i = 0; i < 110; i++)
      saved.client.setQueryData(saved.key('overview', String(i)), overview)
    await saved.flush()
    const restarted = cache(disk.store)
    await restarted.restore()
    expect(restarted.client.getQueryCache().getAll()).toHaveLength(100)
    expect(restarted.client.getQueryData(restarted.key('projects'))).toEqual(projects)
    expect(restarted.client.getQueryData(restarted.key('overview', 'expired'))).toBeUndefined()
  })

  it('caps persisted summary size and tolerates unavailable or damaged storage', async () => {
    const disk = storage()
    const saved = cache(disk.store)
    for (let i = 0; i < 6; i++)
      saved.client.setQueryData(saved.key('apps', String(i)), '字'.repeat(600_000))
    await saved.flush()
    expect(new TextEncoder().encode(JSON.stringify(disk.value())).byteLength).toBeLessThan(
      5_000_000,
    )
    disk.store.read = async () => ({
      version: 1,
      connection: 'broken',
      state: { queries: 'invalid' },
    })
    await expect(cache(disk.store).restore()).resolves.toBeUndefined()
    disk.store.read = async () => {
      throw new Error('Blocked')
    }
    await expect(cache(disk.store).restore()).resolves.toBeUndefined()
    disk.store.write = async () => {
      throw new Error('Full')
    }
    saved.client.setQueryData(saved.key('overview', 'one'), overview)
    await expect(saved.flush()).resolves.toBeUndefined()
  })
})
