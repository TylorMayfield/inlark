import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type {
  StorageEntry,
  StorageFolder,
  StorageLocations,
  StorageProgress,
  StorageServices,
} from './contracts'

function message(cause: unknown) {
  return typeof cause === 'string' && cause.length < 600
    ? cause
    : 'Couldn’t finish that storage action. Try again.'
}

function useStorageController(services: StorageServices) {
  const [locations, setLocations] = useState<StorageLocations>()
  const [progress, setProgress] = useState<StorageProgress>()
  const [folder, setFolder] = useState<StorageFolder>()
  const [loading, setLoading] = useState(false)
  const [starting, setStarting] = useState(false)
  const [trashing, setTrashing] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pendingTrash, setPendingTrash] = useState<{ scanId: number; entry: StorageEntry }>()
  const active = useRef<number | undefined>(undefined)
  const request = useRef(0)
  const lock = useRef(false)
  const locationsLock = useRef(false)

  const loadLocations = useCallback(async () => {
    if (!services.available || locationsLock.current) return
    locationsLock.current = true
    try {
      setLocations(await services.locations())
    } catch (cause) {
      setError(message(cause))
    } finally {
      locationsLock.current = false
    }
  }, [services])

  const browse = useCallback(
    async (entryId: number, offset = 0, id = active.current) => {
      if (!id || lock.current) return
      const token = ++request.current
      setLoading(true)
      setError('')
      try {
        const next = await services.folder(id, entryId, offset)
        if (active.current === id && token === request.current) setFolder(next)
      } catch (cause) {
        if (active.current === id && token === request.current) setError(message(cause))
      } finally {
        if (token === request.current) setLoading(false)
      }
    },
    [services],
  )

  useEffect(() => {
    if (!progress || progress.status !== 'scanning') return
    let alive = true
    let timer: ReturnType<typeof setTimeout>
    let failures = 0
    const id = progress.id
    async function poll() {
      try {
        const next = await services.status(id)
        if (!alive || active.current !== id) return
        failures = 0
        setProgress(next)
        setError('')
        if (next.status !== 'scanning') {
          if (next.status === 'failed')
            setError(next.error || 'Couldn’t finish this scan. Try again.')
          else void browse(0, 0, id)
          return
        }
      } catch (cause) {
        if (!alive || active.current !== id) return
        failures += 1
        if (failures >= 3) setError(message(cause))
      }
      if (alive) timer = setTimeout(poll, failures ? 1500 : 650)
    }
    timer = setTimeout(poll, 250)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [progress?.id, progress?.status, services, browse])

  async function scan(path: string) {
    if (lock.current || starting || progress?.status === 'scanning' || !services.available) return
    lock.current = true
    setStarting(true)
    setPendingTrash(undefined)
    setError('')
    setNotice('')
    try {
      const next = await services.start(path)
      ++request.current
      active.current = next.id
      setFolder(undefined)
      setLoading(false)
      setProgress(next)
    } catch (cause) {
      setError(message(cause))
    } finally {
      lock.current = false
      setStarting(false)
    }
  }

  async function cancel() {
    if (!progress) return
    try {
      await services.cancel(progress.id)
    } catch (cause) {
      setError(message(cause))
    }
  }

  async function reveal(entry: StorageEntry) {
    if (!active.current) return
    try {
      await services.reveal(active.current, entry.id)
    } catch (cause) {
      setError(message(cause))
    }
  }

  function requestTrash(entry: StorageEntry) {
    if (!entry.canTrash || !active.current || lock.current || loading) return
    setError('')
    setPendingTrash({ scanId: active.current, entry })
  }

  async function confirmTrash() {
    if (!pendingTrash || lock.current || pendingTrash.scanId !== active.current) return
    lock.current = true
    setTrashing(true)
    setError('')
    try {
      await services.trash(pendingTrash.scanId, pendingTrash.entry.id)
      setNotice(
        `${pendingTrash.entry.name} moved to ${locations?.platform === 'windows' ? 'the Recycle Bin' : 'Trash'}. Space is reclaimed when you empty it.`,
      )
      setPendingTrash(undefined)
      lock.current = false
      await browse(folder?.entry.id ?? 0, 0, pendingTrash.scanId)
      void loadLocations()
    } catch (cause) {
      setError(message(cause))
      setPendingTrash(undefined)
    } finally {
      lock.current = false
      setTrashing(false)
    }
  }

  return {
    available: services.available,
    locations,
    progress,
    folder,
    loading,
    starting,
    trashing,
    error,
    notice,
    pendingTrash,
    loadLocations,
    browse,
    scan,
    cancel,
    reveal,
    requestTrash,
    confirmTrash,
    dismissTrash: () => {
      if (!lock.current) setPendingTrash(undefined)
    },
  }
}

const StorageContext = createContext<ReturnType<typeof useStorageController> | null>(null)

export function StorageProvider({
  services,
  children,
}: {
  services: StorageServices
  children: ReactNode
}) {
  const controller = useStorageController(services)
  return <StorageContext.Provider value={controller}>{children}</StorageContext.Provider>
}

export function useStorage() {
  const value = useContext(StorageContext)
  if (!value) throw new Error('Storage requires StorageProvider.')
  return value
}
