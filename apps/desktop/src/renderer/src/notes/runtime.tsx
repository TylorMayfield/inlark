import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useBeforeRestart } from '../before-restart'
import { useSavedPreference } from '../saved-preference'
import type {
  NewNote,
  NotePage,
  NotesBucket,
  NotesBucketForm,
  NotesError,
  NotesProgress,
  NotesServices,
} from './contracts'
import { fileHref, notesError, noteTree, titleOf } from './model'

export type NotesPlace = { kind: 'all' } | { kind: 'trash' } | { kind: 'page'; id: string }
export type NotesMessage = { text: string; action?: { label: string; run: () => void } }
type SyncState = {
  running: boolean
  progress: NotesProgress | null
  problem: NotesError | null
}

const isPlace = (value: unknown): value is NotesPlace => {
  if (!value || typeof value !== 'object' || !('kind' in value)) return false
  return value.kind === 'page'
    ? 'id' in value && typeof value.id === 'string'
    : value.kind === 'all' || value.kind === 'trash'
}
const isIds = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((id) => typeof id === 'string')
const samePlace = (a: NotesPlace, b: NotesPlace) =>
  a.kind === b.kind && (a.kind !== 'page' || a.id === (b as { id: string }).id)

/** Long enough for a sentence to be finished before it is sent. */
const afterChange = 4000
const everySoOften = 5 * 60_000
const onReturn = 30_000

function useNotesState(services: NotesServices) {
  const [pages, setPages] = useState<NotePage[] | null>(null)
  const [failure, setFailure] = useState<NotesError | null>(null)
  const [place, setPlace] = useSavedPreference<NotesPlace>(
    'notes',
    'place',
    { kind: 'all' },
    isPlace,
  )
  const [past, setPast] = useState<NotesPlace[]>([])
  const [expandedIds, setExpandedIds] = useSavedPreference<string[]>('notes', 'expanded', [], isIds)
  const [query, setQuery] = useState('')
  const [message, setMessage] = useState<NotesMessage | null>(null)
  /** A page that was just made, so writing can start right away. */
  const [fresh, setFresh] = useState<string | null>(null)
  /** Goes up when pages may have changed other than by writing in them here. */
  const [revision, setRevision] = useState(0)
  const [bucket, setBucket] = useState<NotesBucket | null>()
  const [bucketFailure, setBucketFailure] = useState<NotesError | null>(null)
  const [sync, setSync] = useState<SyncState>({ running: false, progress: null, problem: null })

  const expanded = useMemo(() => new Set(expandedIds), [expandedIds])
  const tree = useMemo(() => noteTree(pages ?? []), [pages])

  const listing = useRef(0)
  const reload = useCallback(async () => {
    const turn = ++listing.current
    try {
      const found = await services.list()
      if (turn !== listing.current) return
      setPages(found)
      setFailure(null)
    } catch (cause) {
      if (turn === listing.current) setFailure(notesError(cause))
    }
  }, [services])

  /** Puts one page's new details in the list without reading all of them again. */
  const noted = useCallback((page: NotePage) => {
    // A list that is on its way may have been read before this change.
    listing.current++
    setPages((all) =>
      !all
        ? all
        : all.some((other) => other.id === page.id)
          ? all.map((other) => (other.id === page.id ? page : other))
          : [...all, page],
    )
  }, [])

  /** The open page saves itself; this makes it do so now. */
  const openPage = useRef<(() => Promise<boolean>) | null>(null)
  const flush = useCallback(async () => (await openPage.current?.()) ?? true, [])
  /** The last page that was closed, until it is saved. Reading waits for it. */
  const closing = useRef<Promise<unknown>>(Promise.resolve())

  const bucketRef = useRef(bucket)
  bucketRef.current = bucket
  const syncing = useRef<Promise<void> | null>(null)
  const again = useRef(false)
  const lastSync = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const syncNow = useCallback((): Promise<void> => {
    clearTimeout(timer.current)
    if (!bucketRef.current) return Promise.resolve()
    if (syncing.current) {
      again.current = true
      return syncing.current
    }
    const run = async () => {
      do {
        again.current = false
        lastSync.current = Date.now()
        setSync((now) => ({ ...now, running: true, progress: null }))
        let problem: NotesError | null = null
        try {
          await flush()
          const result = await services.sync((progress) => setSync((now) => ({ ...now, progress })))
          if (result?.problem) problem = { kind: 'other', message: result.problem }
          if (result?.finished)
            setBucket((now) => (now ? { ...now, finished: result.finished } : now))
          if (result?.received || result?.copies.length) {
            await reload()
            setRevision((n) => n + 1)
          }
          const copy = result?.copies[0]
          if (copy)
            setMessage({
              text:
                result.copies.length === 1
                  ? 'A page was changed in two places. Both versions were kept.'
                  : `${result.copies.length} pages were changed in two places. Both versions of each were kept.`,
              action: {
                label: 'Show my version',
                run: () => go.current({ kind: 'page', id: copy.copy }),
              },
            })
        } catch (cause) {
          problem = notesError(cause)
          if (problem.kind === 'stopped') problem = null
          // Some pages may have arrived before it stopped.
          await reload()
          setRevision((n) => n + 1)
        }
        setSync({ running: false, progress: null, problem })
        if (problem) again.current = false
      } while (again.current)
    }
    syncing.current = run().finally(() => {
      syncing.current = null
    })
    return syncing.current
  }, [flush, reload, services])

  /** Something changed on this computer. */
  const changed = useCallback(() => {
    if (!bucketRef.current) return
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void syncNow(), afterChange)
  }, [syncNow])

  const loadBucket = useCallback(async () => {
    try {
      const found = await services.bucket()
      bucketRef.current = found
      setBucket(found)
      setBucketFailure(null)
      if (found) void syncNow()
    } catch (cause) {
      setBucketFailure(notesError(cause))
    }
  }, [services, syncNow])

  useEffect(() => {
    void reload()
    void loadBucket()
  }, [reload, loadBucket])

  useEffect(() => {
    const returned = () => {
      if (Date.now() - lastSync.current > onReturn) void syncNow()
      // The folder can also be changed by other apps.
      void reload().then(() => setRevision((n) => n + 1))
    }
    const left = () => void flush()
    const hidden = () => {
      if (document.visibilityState === 'hidden') left()
    }
    const interval = setInterval(() => void syncNow(), everySoOften)
    window.addEventListener('focus', returned)
    window.addEventListener('online', returned)
    window.addEventListener('blur', left)
    window.addEventListener('pagehide', left)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      clearInterval(interval)
      clearTimeout(timer.current)
      window.removeEventListener('focus', returned)
      window.removeEventListener('online', returned)
      window.removeEventListener('blur', left)
      window.removeEventListener('pagehide', left)
      document.removeEventListener('visibilitychange', hidden)
    }
  }, [flush, reload, syncNow])

  useBeforeRestart(async () => {
    await closing.current
    return (await flush()) || 'Your note isn’t saved yet. Try again in a moment.'
  })

  const placeRef = useRef(place)
  placeRef.current = place
  const open = useCallback(
    (next: NotesPlace, { replace = false } = {}) => {
      const from = placeRef.current
      if (samePlace(from, next)) return
      if (!replace) setPast((places) => [...places.slice(-49), from])
      setPlace(next)
    },
    [setPlace],
  )
  const go = useRef(open)
  go.current = open
  const back = useCallback(() => {
    const previous = past.at(-1)
    if (!previous) return
    setPast((places) => places.slice(0, -1))
    setPlace(previous)
  }, [past, setPlace])

  const toggle = useCallback(
    (id: string, show?: boolean) =>
      setExpandedIds((ids) =>
        (show ?? !ids.includes(id)) ? [...new Set([...ids, id])] : ids.filter((one) => one !== id),
      ),
    [setExpandedIds],
  )

  const actions = useMemo(() => {
    /** Runs a change, then shows how things are now, whether it worked or not. */
    const change = async (work: () => Promise<unknown>) => {
      try {
        await work()
        changed()
      } catch (cause) {
        setMessage({ text: notesError(cause).message })
      }
      await reload()
    }
    const restore = (id: string) => change(() => services.restore(id))
    return {
      create: async (page: NewNote = {}, { show = true } = {}) => {
        try {
          const made = await services.create(page)
          noted(made)
          if (made.parent) toggle(made.parent, true)
          if (show) {
            setFresh(made.id)
            go.current({ kind: 'page', id: made.id })
          }
          changed()
          return made
        } catch (cause) {
          setMessage({ text: notesError(cause).message })
          return undefined
        }
      },
      star: (id: string, starred: boolean) => change(() => services.star(id, starred)),
      arrange: (id: string, parent: string | null, before: string | null) => {
        if (parent) toggle(parent, true)
        return change(() => services.arrange(id, parent, before))
      },
      trash: async (page: NotePage) => {
        await flush()
        await change(() => services.trash(page.id))
        setMessage({
          text: `“${titleOf(page)}” was moved to Trash.`,
          action: { label: 'Undo', run: () => void restore(page.id) },
        })
      },
      restore,
      remove: (id: string) => change(() => services.remove(id)),
    }
  }, [changed, flush, noted, reload, services, toggle])

  /** For a file that arrived after its page was closed: it goes at the end. */
  const attachLater = useCallback(
    async (id: string, name: string, finished: Promise<string | undefined>) => {
      const file = await finished
      try {
        if (!file) throw new Error()
        await closing.current
        if (placeRef.current.kind === 'page' && placeRef.current.id === id) await flush()
        const { page, body, rev } = await services.read(id)
        const label = name.replace(/[\\[\]]/g, '\\$&')
        const saved = await services.save(id, rev, {
          title: page.title,
          icon: page.icon,
          body: `${body.trimEnd()}\n\n![${label}](${fileHref(file)})\n`.trimStart(),
        })
        noted(saved.page)
        setRevision((n) => n + 1)
        changed()
      } catch {
        setMessage({ text: `“${name}” wasn’t added to its page. Try adding it again.` })
      }
    },
    [changed, flush, noted, services],
  )

  const connect = useCallback(
    async (form: NotesBucketForm) => {
      const connected = await services.connect(form)
      bucketRef.current = connected
      setBucket(connected)
      setBucketFailure(null)
      setSync((now) => ({ ...now, problem: null }))
      void syncNow()
    },
    [services, syncNow],
  )
  const disconnect = useCallback(async () => {
    await services.disconnect()
    bucketRef.current = null
    clearTimeout(timer.current)
    setBucket(null)
    setSync({ running: false, progress: null, problem: null })
  }, [services])

  return {
    services,
    pages,
    tree,
    failure,
    reload,
    noted,
    place,
    open,
    back: past.length ? back : undefined,
    expanded,
    toggle,
    query,
    setQuery,
    message,
    setMessage,
    fresh,
    setFresh,
    revision,
    openPage,
    closing,
    attachLater,
    changed,
    ...actions,
    bucket,
    bucketFailure,
    loadBucket,
    connect,
    disconnect,
    sync,
    syncNow,
  }
}

export type Notes = ReturnType<typeof useNotesState>
const Context = createContext<Notes | null>(null)

export function NotesProvider({
  services,
  children,
}: {
  services: NotesServices
  children: ReactNode
}) {
  return <Context.Provider value={useNotesState(services)}>{children}</Context.Provider>
}

export function useNotes() {
  const notes = useContext(Context)
  if (!notes) throw new Error('Notes are unavailable here')
  return notes
}
