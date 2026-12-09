import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LocalRepositoryStatus } from '@inlark/core'
import {
  RepositoryCache,
  type RepositoryCacheStorage,
} from '../apps/desktop/src/renderer/src/repositories/cache'
import { cachedRepositoryServices } from '../apps/desktop/src/renderer/src/repositories/cached-services'
import { createRepositoryServices } from '../apps/desktop/src/renderer/src/repositories/services'
import { loadCachedQaSnapshot } from '../apps/desktop/src/renderer/src/qa/useQaPortfolio'
import { preloadCode } from '../apps/desktop/src/renderer/src/repositories/useCodePreload'
import type { QaApp } from '../apps/desktop/src/renderer/src/repositories/testing/qa-hub-model'

const status: LocalRepositoryStatus = {
  path: '/fixture/app',
  branch: 'main',
  head: 'before',
  indexVersion: 'index',
  worktreeVersion: 'files',
  branches: ['main'],
  upstream: 'origin/main',
  ahead: 0,
  behind: 0,
  changes: [],
  operation: null,
  author: null,
  lastCommit: null,
  requiresSigning: false,
}
const app = (id: string): QaApp => ({
  projectId: id,
  projectName: id,
  repository: {
    id,
    provider: 'github',
    owner: 'fixture',
    name: id,
    defaultBranch: 'main',
    private: true,
    description: '',
  },
})
const caches: RepositoryCache[] = []
function cache(storage?: RepositoryCacheStorage) {
  const cache = new RepositoryCache(storage)
  caches.push(cache)
  return cache
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
function storage() {
  let snapshot: unknown
  const store: RepositoryCacheStorage = {
    read: async () => structuredClone(snapshot),
    write: async (next) => {
      snapshot = structuredClone(next)
    },
  }
  return { store, value: () => snapshot }
}
function fixture(saved = cache()) {
  const invoke = vi.fn(async <T>(command: string) => {
    const result = {
      repository_local_status: status,
      repository_tasks: [],
      repository_check_runs: [],
      repository_check_environment: {
        qaReports: [],
        features: [],
        configuration: { profiles: [] },
      },
      repository_flows: { flows: [], explorations: [], warnings: [] },
      repository_screens: { screens: [], warnings: [] },
      repository_screen_scan: {
        scannedAt: 1,
        screens: [],
        problems: [],
        computedLinks: 0,
        notes: [],
      },
      repository_maestro_environment: { installed: true, devices: [], scripts: [] },
      repository_dependencies_saved: null,
    }[command]
    if (result === undefined) throw new Error(`Unexpected command: ${command}`)
    return result as T
  })
  return {
    saved,
    invoke,
    services: cachedRepositoryServices(createRepositoryServices(invoke, true), saved),
  }
}

afterEach(async () => {
  for (const saved of caches.splice(0)) {
    await saved.flush()
    saved.client.clear()
  }
  vi.useRealTimers()
})

describe('Code caching and preloading', () => {
  it('deduplicates concurrent native reads and serves fresh data across view visits', async () => {
    const saved = cache()
    const response = deferred<LocalRepositoryStatus>()
    const load = vi.fn(() => response.promise)
    const a = saved.read('app', 'status', load)
    const b = saved.read('app', 'status', load)
    expect(load).toHaveBeenCalledTimes(1)
    response.resolve(status)
    await Promise.all([a, b])
    expect(saved.peek('app', 'status')).toEqual(status)
    expect(await saved.read('app', 'status', load)).toEqual(status)
    expect(load).toHaveBeenCalledTimes(1)
    expect(saved.peek('other', 'status')).toBeUndefined()
    expect(cache().peek('app', 'status')).toBeUndefined()
  })

  it('keeps cached results visible while a stale read refreshes, including when refresh fails', async () => {
    const saved = cache()
    saved.client.setQueryData(saved.key('app', 'status'), status, { updatedAt: Date.now() - 5000 })
    const response = deferred<LocalRepositoryStatus>()
    const refresh = saved.read('app', 'status', () => response.promise)
    expect(saved.peek('app', 'status')).toEqual(status)
    response.resolve({ ...status, head: 'after' })
    await refresh
    expect(saved.peek<LocalRepositoryStatus>('app', 'status')?.head).toBe('after')
    await saved.invalidate('app', 'status')
    await expect(
      saved.read('app', 'status', async () => {
        throw new Error('Offline')
      }),
    ).rejects.toThrow('Offline')
    expect(saved.peek<LocalRepositoryStatus>('app', 'status')?.head).toBe('after')
  })

  it('invalidates derived data after mutations and ignores a superseded native reply', async () => {
    const saved = cache()
    const response = deferred<LocalRepositoryStatus>()
    const after = { ...status, head: 'after' }
    const invoke = vi.fn(async <T>(command: string) => {
      if (command === 'repository_local_status') return response.promise as Promise<T>
      if (command === 'repository_commit') return after as T
      throw new Error(command)
    })
    const services = cachedRepositoryServices(createRepositoryServices(invoke, true), saved)
    saved.write('app', 'qa-summary', { old: true })
    saved.write('app', 'environment', { old: true })
    const oldRead = services.local.status('app').catch(() => {})
    await services.local.commit('app', {
      message: 'Commit',
      expectedHead: 'before',
      expectedIndex: 'index',
      expectedBranch: 'main',
    })
    response.resolve(status)
    await oldRead
    expect(saved.peek('app', 'status')).toEqual(after)
    expect(saved.client.getQueryState(saved.key('app', 'qa-summary'))?.isInvalidated).toBe(true)
    expect(saved.client.getQueryState(saved.key('app', 'environment'))?.isInvalidated).toBe(true)
  })

  it('warms QA summaries without device discovery and shares data with detailed QA', async () => {
    const { saved, services, invoke } = fixture()
    await preloadCode(saved, services, [app('one')])
    expect(saved.peek('one', 'qa-summary')).toMatchObject({ loading: false, status })
    expect(
      invoke.mock.calls.some(([command]) => command === 'repository_maestro_environment'),
    ).toBe(false)
    const calls = invoke.mock.calls.length
    await loadCachedQaSnapshot(saved, services, app('one'))
    expect(invoke.mock.calls).toHaveLength(calls)
    await loadCachedQaSnapshot(saved, services, app('one'), true)
    expect(invoke.mock.calls).toHaveLength(calls + 1)
    expect(invoke.mock.calls.at(-1)?.[0]).toBe('repository_maestro_environment')
  })

  it('limits background preloading to two apps and stops scheduling after navigation away', async () => {
    const { saved, services } = fixture()
    const gate = deferred<LocalRepositoryStatus>()
    const read = vi.fn(() => gate.promise)
    services.local.status = read
    let active = true
    const loading = preloadCode(
      saved,
      services,
      [app('one'), app('two'), app('three')],
      () => active,
    )
    expect(read).toHaveBeenCalledTimes(2)
    active = false
    gate.resolve(status)
    await loading
    expect(read).toHaveBeenCalledTimes(2)
    expect(saved.peek('three', 'qa-summary')).toBeUndefined()
  })

  it('shares the two-app preload limit across overlapping navigation effects', async () => {
    const { saved, services } = fixture()
    const gate = deferred<LocalRepositoryStatus>()
    let concurrent = 0
    let maximum = 0
    const read = vi.fn(async () => {
      concurrent++
      maximum = Math.max(maximum, concurrent)
      try {
        return await gate.promise
      } finally {
        concurrent--
      }
    })
    services.local.status = read
    const first = preloadCode(saved, services, [app('one'), app('two')])
    const second = preloadCode(saved, services, [app('three'), app('four')])
    expect(read).toHaveBeenCalledTimes(2)
    gate.resolve(status)
    await Promise.all([first, second])
    expect(read).toHaveBeenCalledTimes(4)
    expect(maximum).toBe(2)
  })

  it('rejects an old dependency scan if the checkout changes while it runs', async () => {
    const saved = cache()
    const gate = deferred<unknown>()
    const invoke = vi.fn(async <T>(command: string) => {
      if (command === 'repository_dependencies') return gate.promise as Promise<T>
      if (command === 'repository_switch_branch') return { ...status, branch: 'feature' } as T
      throw new Error(command)
    })
    const services = cachedRepositoryServices(createRepositoryServices(invoke, true), saved)
    saved.write('app', 'dependencies', { current: true })
    const checking = services.dependencies('app')
    await services.local.switchBranch('app', 'feature')
    gate.resolve({ obsolete: true })
    await expect(checking).rejects.toThrow('repository changed')
    expect(saved.peek('app', 'dependencies')).toEqual({ current: true })
    expect(saved.client.getQueryState(saved.key('app', 'dependencies'))?.isInvalidated).toBe(true)
  })

  it('persists metadata for restart but excludes task conversations, checkout state and devices', async () => {
    const disk = storage()
    const saved = cache(disk.store)
    saved.write('app', 'flows', { flows: [], explorations: [], warnings: [] })
    saved.write('app', 'tasks', [{ prompt: 'private conversation' }])
    saved.write('app', 'status', status)
    saved.write('app', 'maestro', { devices: ['device'] })
    saved.write('app', 'qa-summary', { tasks: ['private conversation'] })
    await saved.flush()
    expect(JSON.stringify(disk.value())).not.toMatch(/private conversation|checkout|before|device/)
    const restarted = cache(disk.store)
    await restarted.restore()
    expect(restarted.peek('app', 'flows')).toEqual({ flows: [], explorations: [], warnings: [] })
    expect(restarted.client.getQueryState(restarted.key('app', 'flows'))?.isInvalidated).toBe(true)
    expect(restarted.peek('app', 'tasks')).toBeUndefined()
  })

  it('does not resurrect old metadata when a slow restore outlives a repository mutation', async () => {
    const disk = storage()
    const saved = cache(disk.store)
    saved.write('app', 'environment', { old: true })
    await saved.flush()
    const snapshot = disk.value()
    const gate = deferred<unknown>()
    disk.store.read = () => gate.promise
    const restarted = cache(disk.store)
    const restoring = restarted.restore()
    await restarted.invalidate('app')
    gate.resolve(snapshot)
    await restoring
    expect(restarted.peek('app', 'environment')).toBeUndefined()
  })

  it('bounds memory history, expires old disk snapshots and tolerates storage failure', async () => {
    const disk = storage()
    const saved = cache(disk.store)
    for (let i = 0; i < 140; i++) saved.write(String(i), 'flows', { flows: [] })
    expect(saved.client.getQueryCache().getAll().length).toBeLessThanOrEqual(128)
    saved.client.setQueryData(
      saved.key('expired', 'flows'),
      { flows: [] },
      { updatedAt: Date.now() - 25 * 60 * 60_000 },
    )
    await saved.flush()
    const restarted = cache(disk.store)
    await restarted.restore()
    expect(restarted.peek('expired', 'flows')).toBeUndefined()
    disk.store.read = async () => {
      throw new Error('Blocked')
    }
    await expect(cache(disk.store).restore()).resolves.toBeUndefined()
    disk.store.write = async () => {
      throw new Error('Full')
    }
    saved.write('app', 'flows', { flows: [] })
    await expect(saved.flush()).resolves.toBeUndefined()
  })
})
