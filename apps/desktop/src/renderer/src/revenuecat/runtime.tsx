import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { RevenueCatServices, RevenueTab } from './contracts'
import { revenueError, revenueTab } from './model'
import { useRevenuePage } from './useRevenuePage'
import { revenueProjectDirectory } from './project-directory'
import { allRevenueProjects, loadCachedRevenuePortfolio } from './portfolio'
import { RevenueCache } from './cache'
import { RevenueCacheContext, useRevenueCache, useRevenueResource } from './cache-runtime'

function preference(key: string) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* Session navigation remains usable. */
  }
}

function useRevenueState(services: RevenueCatServices) {
  const cache = useRevenueCache()
  const [connected, setConnected] = useState<boolean>()
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(services.available)
  const [revision, setRevision] = useState(0)
  const [restore, setRestore] = useState(0)
  const busy = useRef(false)
  useEffect(() => {
    if (!services.available) return
    let active = true
    setChecking(true)
    setError('')
    void services
      .connected()
      .then(
        async (value) => {
          if (!active) return
          if (value) await cache.restore()
          else await cache.clear()
          if (active) setConnected(value)
        },
        (error) => {
          if (active) setError(revenueError(error))
        },
      )
      .finally(() => {
        if (active) setChecking(false)
      })
    return () => {
      active = false
    }
  }, [services, restore, cache])
  const projects = useRevenuePage(connected && !checking ? cache.key('projects') : null, () =>
    revenueProjectDirectory((cursor) => services.projects(cursor)),
  )
  const refreshProjects = useCallback(() => {
    if (connected && !projects.busy) projects.reload()
  }, [connected, projects.busy, projects.reload])
  const portfolio = useRevenueResource(
    connected && !checking && projects.items.length
      ? cache.key(
          'portfolio',
          projects.items.map(({ id, name }) => [id, name]),
        )
      : null,
    (signal) =>
      loadCachedRevenuePortfolio(cache, projects.items, (id) => services.overview(id), signal),
  )
  const [savedProject, setSavedProject] = useState(
    () => preference('revenuecat-scope-v1') ?? allRevenueProjects,
  )
  const project = projects.items.find((item) => item.id === savedProject)
  const allProjects = !project
  const [savedTab, setTab] = useState<RevenueTab>(() => revenueTab(preference('revenuecat-tab')))
  const tab = allProjects ? 'overview' : savedTab
  return {
    services,
    connected,
    checking,
    error,
    revision,
    projects,
    portfolio,
    cache,
    refresh: () => void cache.refresh(),
    refreshProjects,
    project,
    allProjects,
    selectedScope: project?.id ?? allRevenueProjects,
    tab,
    selectProject: (id: string) => {
      if (allProjects || id === allRevenueProjects) {
        setTab('overview')
        save('revenuecat-tab', 'overview')
      }
      setSavedProject(id)
      save('revenuecat-scope-v1', id)
    },
    selectTab: (tab: RevenueTab) => {
      setTab(tab)
      save('revenuecat-tab', tab)
    },
    retryConnection: () => setRestore((n) => n + 1),
    connect: async (token: string) => {
      if (busy.current || checking)
        throw new Error('A RevenueCat connection change is already in progress.')
      busy.current = true
      setChecking(true)
      try {
        await services.connect(token)
        await cache.clear()
        setConnected(true)
        setRevision((n) => n + 1)
        setError('')
      } finally {
        busy.current = false
        setChecking(false)
      }
    },
    disconnect: async () => {
      if (busy.current || checking)
        throw new Error('A RevenueCat connection change is already in progress.')
      busy.current = true
      setChecking(true)
      try {
        await services.disconnect()
        await cache.clear()
        setConnected(false)
        setRevision((n) => n + 1)
        setError('')
      } finally {
        busy.current = false
        setChecking(false)
      }
    },
  }
}

const RevenueContext = createContext<ReturnType<typeof useRevenueState> | null>(null)
export function RevenueCatProvider({
  services,
  children,
  cache: suppliedCache,
}: {
  services: RevenueCatServices
  children: ReactNode
  cache?: RevenueCache
}) {
  const [cache] = useState(() => suppliedCache ?? new RevenueCache())
  useEffect(() => {
    cache.client.mount()
    const flush = () => void cache.flush()
    const visibility = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    const focus = () =>
      void cache.client.refetchQueries({ type: 'active', stale: true }, { cancelRefetch: false })
    window.addEventListener('focus', focus)
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      cache.client.unmount()
      window.removeEventListener('focus', focus)
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', visibility)
      flush()
    }
  }, [cache])
  return (
    <RevenueCacheContext.Provider value={cache}>
      <RevenueState services={services}>{children}</RevenueState>
    </RevenueCacheContext.Provider>
  )
}

function RevenueState({
  services,
  children,
}: {
  services: RevenueCatServices
  children: ReactNode
}) {
  const value = useRevenueState(services)
  return <RevenueContext.Provider value={value}>{children}</RevenueContext.Provider>
}
export function useRevenueCat() {
  const value = useContext(RevenueContext)
  if (!value) throw new Error('RevenueCat features require RevenueCatProvider.')
  return value
}

/** For views that can also render where no RevenueCat provider is mounted. */
export function useOptionalRevenueCat() {
  return useContext(RevenueContext)
}
