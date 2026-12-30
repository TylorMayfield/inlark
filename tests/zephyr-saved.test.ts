import { QueryClient } from '../apps/desktop/node_modules/@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  SavedZephyr,
  type SavedQuery,
  type SavedStorage,
} from '../apps/desktop/src/renderer/src/zephyr/saved'

const me = 'example.atlassian.net:me'
const list = ['mine', 'example.atlassian.net', 'me', ['SHOP']]

function memory(entries = new Map<string, SavedQuery>()) {
  const storage: SavedStorage = {
    all: async () => structuredClone([...entries]),
    put: async (id, value) => entries.set(id, structuredClone(value)),
    remove: async (id) => entries.delete(id),
    clear: async () => entries.clear(),
  }
  return { entries, storage }
}
function start(storage: SavedStorage) {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
  return { client, saved: new SavedZephyr(client, storage) }
}

beforeEach(() => void vi.useFakeTimers({ now: new Date(2026, 11, 30, 12) }))
afterEach(() => void vi.useRealTimers())

it('brings tests back after a restart, as old as they are', async () => {
  const { storage } = memory()
  const first = start(storage)
  await first.saved.open(me)
  const then = Date.now()
  first.client.setQueryData(list, { tests: ['SHOP-T1'] })
  first.client.setQueryData(['options', 'site', 'SHOP'], 'not kept')
  await vi.advanceTimersByTimeAsync(2_000)

  vi.setSystemTime(then + 3_600_000)
  const second = start(storage)
  await second.saved.open(me)
  expect(second.client.getQueryData(list)).toEqual({ tests: ['SHOP-T1'] })
  expect(second.client.getQueryState(list)?.dataUpdatedAt).toBe(then)
  expect(second.client.getQueryCache().getAll()).toHaveLength(1)
})

it('never shows or keeps the tests of another account', async () => {
  const { storage, entries } = memory()
  const first = start(storage)
  await first.saved.open(me)
  first.client.setQueryData(list, 'mine')
  await first.saved.flush()
  expect(entries.size).toBe(1)

  const second = start(storage)
  await second.saved.open('example.atlassian.net:robin')
  expect(second.client.getQueryData(list)).toBeUndefined()
  expect(entries.size).toBe(0)

  await first.saved.open('other.atlassian.net:me')
  expect(first.client.getQueryData(list)).toBeUndefined()
})

it('forgets everything when Zephyr is disconnected, also what was about to be written', async () => {
  const { storage, entries } = memory()
  const { client, saved } = start(storage)
  await saved.open(me)
  client.setQueryData(list, 'one')
  await saved.flush()
  client.setQueryData(['key'], { site: 'example.atlassian.net' })
  client.setQueryData(list, 'two')
  void saved.flush()
  await saved.clear()
  await vi.advanceTimersByTimeAsync(20_000)
  expect(entries.size).toBe(0)
  expect(client.getQueryData(list)).toBeUndefined()
  expect(client.getQueryData(['key'])).toBeTruthy()

  // Clearing while it is still being read back wins too.
  client.setQueryData(list, 'three')
  await saved.open(me)
  await saved.flush()
  const next = start(storage)
  const opening = next.saved.open(me)
  await next.saved.clear()
  await opening
  expect(next.client.getQueryData(list)).toBeUndefined()
  expect(entries.size).toBe(0)
})

it('drops what is too old or has another shape, and keeps newer answers', async () => {
  const day = 86_400_000
  const entry = (key: unknown[], age: number, version = 1): [string, SavedQuery] => [
    JSON.stringify(key),
    { version, owner: me, key, data: 'saved', updatedAt: Date.now() - age },
  ]
  const { storage, entries } = memory(
    new Map([
      entry(['mine'], day),
      entry(['recent'], 31 * day),
      entry(['cycles'], day, 0),
      entry(['library'], day),
      ...Array.from({ length: 205 }, (_, index) => entry(['case', index], index)),
    ]),
  )
  const { client, saved } = start(storage)
  client.setQueryData(['library'], 'new')
  await saved.open(me)
  expect(client.getQueryData(['mine'])).toBe('saved')
  expect(client.getQueryData(['library'])).toBe('new')
  expect(client.getQueryData(['recent'])).toBeUndefined()
  expect(client.getQueryData(['cycles'])).toBeUndefined()
  expect(client.getQueryData(['case', 0])).toBe('saved')
  expect(client.getQueryData(['case', 204])).toBeUndefined()
  expect(entries.size).toBe(202)
})

it('opens without saved tests when the disk fails or never answers', async () => {
  const { storage } = memory()
  const failing = start({ ...storage, all: () => Promise.reject(new Error('blocked')) })
  await failing.saved.open(me)
  const hanging = start({ ...storage, all: () => new Promise(() => undefined) })
  const opened = vi.fn()
  void hanging.saved.open(me).then(opened)
  await vi.advanceTimersByTimeAsync(2_000)
  expect(opened).toHaveBeenCalled()
})
