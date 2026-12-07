import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react'
import type { RepositoryServices } from './contracts'
import { RepositoryCache, repositoryCacheStorage } from './cache'
import { cachedRepositoryServices } from './cached-services'

const RepositoryContext = createContext<RepositoryServices | null>(null)
const RepositoryCacheContext = createContext<RepositoryCache | null>(null)

export function RepositoryProvider({
  services,
  children,
  persistent = false,
}: {
  services: RepositoryServices
  children: ReactNode
  persistent?: boolean
}) {
  const cache = useMemo(
    () =>
      new RepositoryCache(persistent && services.available ? repositoryCacheStorage() : undefined),
    [services, persistent],
  )
  const cached = useMemo(() => cachedRepositoryServices(services, cache), [services, cache])
  useEffect(() => {
    void cache.restore()
    const flush = () => void cache.flush()
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [cache])
  return (
    <RepositoryCacheContext.Provider value={cache}>
      <RepositoryContext.Provider value={cached}>{children}</RepositoryContext.Provider>
    </RepositoryCacheContext.Provider>
  )
}

export function useRepositoryCache(): RepositoryCache {
  const cache = useContext(RepositoryCacheContext)
  if (!cache) throw new Error('Repository features require RepositoryProvider.')
  return cache
}

export function useRepositoryServices(): RepositoryServices {
  const services = useContext(RepositoryContext)
  if (!services) throw new Error('Repository features require RepositoryProvider.')
  return services
}
