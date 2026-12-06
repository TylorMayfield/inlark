import { invoke, isTauri } from '@tauri-apps/api/core'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { decodeCalendar, type CalendarEvent } from './calendar'
import type { ParsedFeed } from './calendar-feed-parser'
import { googleCalendarSettingsUrl } from './calendar-connection'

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
  const available = isTauri()
  const [feeds, setFeeds] = useState<Feed[]>([])
  const [cache, setCache] = useState<Cache>(readCache)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [ready, setReady] = useState(!available)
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
    if (!available) return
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
  }, [available])
  const events: SubscribedEvent[] = feeds.flatMap((feed) =>
    (cache[feed.id]?.events ?? []).map((event) => ({
      ...event,
      id: feed.id + ':' + event.id,
      source: feed.name,
    })),
  )
  return {
    available,
    feeds,
    cache,
    errors,
    busy,
    problem,
    ready,
    events,
    add,
    remove,
    refresh,
    load,
  }
}

export function CalendarSubscriptions({
  sync,
  googleAccount,
  startGoogle = false,
}: {
  sync: ReturnType<typeof useCalendarSubscriptions>
  googleAccount?: string
  startGoogle?: boolean
}) {
  const [name, setName] = useState(startGoogle ? 'Google Calendar' : '')
  const [link, setLink] = useState('')
  const [confirm, setConfirm] = useState('')
  const [form, setForm] = useState<'google' | 'other' | null>(startGoogle ? 'google' : null)
  const [error, setError] = useState('')
  const nameInput = useRef<HTMLInputElement>(null)
  const googleButton = useRef<HTMLButtonElement>(null)
  const otherButton = useRef<HTMLButtonElement>(null)
  const refreshButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (form) nameInput.current?.focus()
  }, [form])
  function begin(kind: 'google' | 'other') {
    setName(kind === 'google' ? 'Google Calendar' : '')
    setLink('')
    setError('')
    setForm(kind)
  }
  function closeForm() {
    setForm(null)
    setLink('')
    setName('')
    setError('')
    requestAnimationFrame(() => {
      const opener = form === 'google' ? googleButton.current : otherButton.current
      ;(opener && !opener.disabled ? opener : refreshButton.current)?.focus()
    })
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!sync.available || sync.busy) return
    if (form === 'google') {
      try {
        const url = new URL(link.trim())
        if (url.protocol !== 'https:' || url.hostname !== 'calendar.google.com') throw new Error()
      } catch {
        setError('Paste the secret iCal address from Google Calendar.')
        return
      }
    }
    setError('')
    if (await sync.add(name, link)) {
      closeForm()
    }
  }
  return (
    <section className="cal-subscriptions" aria-label="Subscribed calendars">
      <header className="cal-form-top">
        <h3>Subscribed calendars</h3>
        <button
          ref={refreshButton}
          className="cal-button"
          disabled={!sync.available || sync.busy}
          onClick={() => void (sync.ready ? sync.refresh() : sync.load())}
        >
          {sync.busy ? 'Syncing…' : sync.ready ? 'Refresh now' : 'Retry'}
        </button>
      </header>
      <p className="cal-sub-help">Read-only. Refreshes every 15 minutes while inlark is open.</p>
      {!sync.available && (
        <p className="cal-sub-help">Open the desktop app to connect calendar subscriptions.</p>
      )}
      {sync.problem && (
        <p className="cal-error" role="alert">
          {sync.problem}
        </p>
      )}
      {!form && (
        <div className="cal-google-connect">
          <strong>Bring your Google Calendar along</strong>
          <p className="cal-sub-help">
            Your Gmail app password connects mail only. Subscribe separately to see your calendar
            events here.
          </p>
          {googleAccount && <p className="cal-sub-help cal-account">Gmail: {googleAccount}</p>}
          <button
            ref={googleButton}
            className="cal-button cal-add"
            disabled={!sync.ready || sync.busy || sync.feeds.length >= 8}
            onClick={() => begin('google')}
          >
            {sync.feeds.some((feed) => feed.provider === 'Google Calendar')
              ? 'Add another Google calendar'
              : 'Connect Google Calendar'}
          </button>
        </div>
      )}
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
          {form === 'google' && (
            <div className="cal-google-setup">
              <h3>Connect Google Calendar</h3>
              <p className="cal-sub-help">
                View your Google events here. Changes made in Google refresh automatically.
              </p>
              <a
                className="cal-button cal-settings-link"
                href={googleCalendarSettingsUrl(googleAccount)}
                target="_blank"
                rel="noreferrer"
                onClick={(event) => {
                  if (!sync.available) return
                  event.preventDefault()
                  void invoke('open_mail_link', {
                    url: googleCalendarSettingsUrl(googleAccount),
                  }).catch(() =>
                    setError(
                      'Could not open your browser. Open Google Calendar settings manually.',
                    ),
                  )
                }}
              >
                Open Google Calendar settings ↗
              </a>
              {googleAccount && <p className="cal-sub-help cal-account">Use {googleAccount}.</p>}
              <ol className="cal-setup-steps">
                <li>Under “Settings for my calendars”, choose your calendar.</li>
                <li>Open “Integrate calendar”.</li>
                <li>Copy “Secret address in iCal format” and paste it below.</li>
              </ol>
              <p className="cal-sub-help">
                Keep the link private; anyone with it can read your events. If it’s missing on a
                work or school account, ask your administrator. No need to make your calendar
                public.
              </p>
            </div>
          )}
          <label>
            Calendar name
            <input
              ref={nameInput}
              value={name}
              maxLength={60}
              required
              disabled={sync.busy}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            {form === 'google' ? 'Secret iCal address' : 'iCalendar link'}
            <input
              type="password"
              value={link}
              maxLength={2048}
              required
              disabled={sync.busy}
              autoComplete="new-password"
              spellCheck={false}
              onChange={(e) => {
                setLink(e.target.value)
                setError('')
              }}
            />
          </label>
          {form === 'other' && (
            <p className="cal-sub-help">
              Paste a Google iCal address, iCloud shared link, or Outlook published ICS link. Anyone
              with a private or published link may be able to read its events.
            </p>
          )}
          {error && (
            <p className="cal-error" role="alert">
              {error}
            </p>
          )}
          <div className="cal-form-actions">
            <button className="cal-button" type="button" disabled={sync.busy} onClick={closeForm}>
              Cancel
            </button>
            <button
              className="cal-button cal-add"
              type="submit"
              disabled={!sync.available || sync.busy}
            >
              {sync.busy ? 'Connecting…' : form === 'google' ? 'Connect calendar' : 'Subscribe'}
            </button>
          </div>
        </form>
      ) : (
        <button
          ref={otherButton}
          className="cal-button cal-add"
          disabled={!sync.ready || sync.busy || sync.feeds.length >= 8}
          onClick={() => begin('other')}
        >
          + Other calendar
        </button>
      )}
    </section>
  )
}
