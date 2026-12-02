import { invoke } from '@tauri-apps/api/core'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { decodeCalendar, type CalendarEvent } from './calendar'
import type { ParsedFeed } from './calendar-feed-parser'

type Feed = { id: string; name: string; provider: string }
type Snapshot = ParsedFeed & { time: number }
type Cache = Record<string, Snapshot>
export type SubscribedEvent = CalendarEvent & { source: string }

const cacheKey = 'inlark.calendar.feeds.v1'
const refreshInterval = 15 * 60 * 1000
const safeId = (id: string) => /^[a-f0-9]{64}$/.test(id)

function readCache(): Cache {
  const cache: Cache = {}
  try {
    const raw = localStorage.getItem(cacheKey)
    if (!raw || raw.length > 4_000_000) return cache
    for (const [id, value] of Object.entries(JSON.parse(raw) as Cache).slice(0, 8)) {
      if (!safeId(id) || !Number.isFinite(value?.time) || typeof value.limited !== 'boolean')
        continue
      cache[id] = { ...value, events: decodeCalendar(JSON.stringify(value.events)) }
    }
  } catch {
    // Cached entries will be recovered during a fresh sync.
  }
  return cache
}

function parseInWorker(data: string): Promise<ParsedFeed> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./calendar-parser.worker.ts', import.meta.url), {
      type: 'module',
    })
    const stop = (value: ParsedFeed | null) => {
      window.clearTimeout(timer)
      worker.terminate()
      if (value) resolve(value)
      else reject(new Error('This calendar feed could not be read.'))
    }
    const timer = window.setTimeout(() => stop(null), 4000)
    worker.onmessage = (event: MessageEvent<ParsedFeed | null>) => stop(event.data)
    worker.onerror = () => stop(null)
    worker.postMessage(data)
  })
}

export function useCalendarSubscriptions() {
  const [feeds, setFeeds] = useState<Feed[]>([])
  const [cache, setCache] = useState<Cache>(readCache)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [ready, setReady] = useState(false)
  const busyRef = useRef(false)
  const live = useRef(false)
  const cacheRef = useRef(cache)
  function updateCache(next: Cache) {
    cacheRef.current = next
    setCache(next)
    try {
      localStorage.setItem(cacheKey, JSON.stringify(next))
    } catch {
      setProblem(
        'Subscribed calendars will refresh, but this device could not save an offline copy.',
      )
    }
  }

  function errorText(error: unknown) {
    // Native commands return fixed, URL-free error messages. Never show raw js/network errors.
    return typeof error === 'string'
      ? error
      : 'Could not read this calendar. Check its subscription link.'
  }

  async function refreshOne(feed: Feed) {
    try {
      const raw = await invoke<string>('calendar_feeds_refresh', { id: feed.id })
      const result = await parseInWorker(raw)
      if (!live.current) return
      updateCache({ ...cacheRef.current, [feed.id]: { ...result, time: Date.now() } })
      setErrors((old) => ({ ...old, [feed.id]: '' }))
    } catch (error) {
      if (live.current) setErrors((old) => ({ ...old, [feed.id]: errorText(error) }))
    }
  }

  async function run(action: () => Promise<void>) {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setProblem('')
    try {
      await action()
    } catch (error) {
      if (live.current) setProblem(errorText(error))
    } finally {
      busyRef.current = false
      if (live.current) setBusy(false)
    }
  }

  async function load() {
    await run(async () => {
      const list = await invoke<Feed[]>('calendar_feeds_list')
      if (!live.current) return
      if (!Array.isArray(list)) throw new Error('Missing subscriptions')
      setFeeds(list)
      setReady(true)
      const listed = new Set(list.map((feed) => feed.id))
      const next = Object.fromEntries(
        Object.entries(cacheRef.current).filter(([id]) => listed.has(id)),
      )
      if (Object.keys(next).length !== Object.keys(cacheRef.current).length) updateCache(next)
      for (const feed of list) {
        if (Date.now() - (cacheRef.current[feed.id]?.time ?? 0) >= refreshInterval)
          await refreshOne(feed)
        if (!live.current) return
      }
    })
  }

  function refresh() {
    return run(async () => {
      for (const feed of feeds) {
        await refreshOne(feed)
        if (!live.current) return
      }
    })
  }

  async function add(name: string, link: string) {
    let added = false
    await run(async () => {
      const feed = await invoke<Feed>('calendar_feeds_add', { name, link })
      if (!live.current) return
      setFeeds((old) => [...old, feed])
      added = true
      await refreshOne(feed)
    })
    return added
  }

  function remove(id: string) {
    return run(async () => {
      await invoke('calendar_feeds_remove', { id })
      if (!live.current) return
      setFeeds((old) => old.filter((feed) => feed.id !== id))
      const next = { ...cacheRef.current }
      delete next[id]
      updateCache(next)
    })
  }

  useEffect(() => {
    // Defer the initial read until after StrictMode's development setup/cleanup cycle.
    live.current = true
    const start = window.setTimeout(() => void load(), 0)
    const timer = window.setInterval(() => void load(), refreshInterval)
    return () => {
      live.current = false
      window.clearTimeout(start)
      window.clearInterval(timer)
    }
    // The interval uses only mutable cache and native state, not a rendered snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const events: SubscribedEvent[] = feeds.flatMap((feed) =>
    (cache[feed.id]?.events ?? []).map((event) => ({
      ...event,
      id: feed.id + ':' + event.id,
      source: feed.name,
    })),
  )
  return { feeds, cache, errors, busy, problem, ready, events, add, remove, refresh, load }
}

export function CalendarSubscriptions({
  sync,
}: {
  sync: ReturnType<typeof useCalendarSubscriptions>
}) {
  const [name, setName] = useState('')
  const [link, setLink] = useState('')
  const [confirm, setConfirm] = useState('')
  const [form, setForm] = useState(false)
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (await sync.add(name, link)) {
      setLink('')
      setName('')
      setForm(false)
    }
  }
  return (
    <section className="cal-subscriptions" aria-label="Subscribed calendars">
      <header className="cal-form-top">
        <h3>Subscribed calendars</h3>
        <button
          className="cal-button"
          disabled={sync.busy}
          onClick={() => void (sync.ready ? sync.refresh() : sync.load())}
        >
          {sync.busy ? 'Syncing…' : sync.ready ? 'Refresh now' : 'Retry'}
        </button>
      </header>
      <p className="cal-sub-help">Read-only. Refreshes every 15 minutes while Calendar is open.</p>
      {sync.problem && (
        <p className="cal-error" role="alert">
          {sync.problem}
        </p>
      )}
      {!sync.feeds.length && sync.ready && <p className="cal-sub-help">No calendars subscribed.</p>}
      <ul className="cal-feed-list">
        {sync.feeds.map((feed) => {
          const snapshot = sync.cache[feed.id]
          const error = sync.errors[feed.id]
          return (
            <li key={feed.id}>
              <div className="cal-form-top">
                <strong>{feed.name}</strong>
                <button
                  className="cal-button cal-delete"
                  aria-label={
                    confirm === feed.id ? 'Confirm remove ' + feed.name : 'Remove ' + feed.name
                  }
                  disabled={sync.busy}
                  onClick={() => {
                    if (confirm !== feed.id) setConfirm(feed.id)
                    else {
                      setConfirm('')
                      void sync.remove(feed.id)
                    }
                  }}
                >
                  {confirm === feed.id ? 'Confirm remove' : 'Remove'}
                </button>
              </div>
              <p className="cal-sub-help">
                {feed.provider}
                {snapshot
                  ? ' · Synced ' + new Date(snapshot.time).toLocaleString()
                  : ' · Not yet synced'}
              </p>
              {error && (
                <p className="cal-error" role="status">
                  {error}
                  {snapshot ? ' Showing the last synced copy.' : ''}
                </p>
              )}
              {snapshot?.limited && (
                <p className="cal-sub-help">
                  Some events could not be displayed or hit the feed limit.
                </p>
              )}
            </li>
          )
        })}
      </ul>
      {form ? (
        <form
          className="cal-form cal-sub-form"
          onSubmit={(event) => void submit(event)}
          autoComplete="off"
        >
          <label>
            Calendar name
            <input value={name} maxLength={60} required onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            iCalendar link
            <input
              type="password"
              value={link}
              maxLength={2048}
              required
              autoComplete="new-password"
              onChange={(e) => setLink(e.target.value)}
            />
          </label>
          <p className="cal-sub-help">
            Paste a Google iCal address, iCloud shared link, or Outlook published ICS link. Anyone
            with a private or published link may be able to read its events.
          </p>
          <div className="cal-form-actions">
            <button
              className="cal-button"
              type="button"
              disabled={sync.busy}
              onClick={() => {
                setForm(false)
                setLink('')
                setName('')
              }}
            >
              Cancel
            </button>
            <button className="cal-button cal-add" type="submit" disabled={sync.busy}>
              Subscribe
            </button>
          </div>
        </form>
      ) : (
        <button
          className="cal-button cal-add"
          disabled={!sync.ready || sync.busy || sync.feeds.length >= 8}
          onClick={() => setForm(true)}
        >
          + Subscribe
        </button>
      )}
    </section>
  )
}
