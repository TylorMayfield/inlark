import { QueryClientProvider } from '@tanstack/react-query'
import { createContext, useContext, type ReactNode } from 'react'
import type { NativeMailCache } from '../native-mail-cache'
import type { NativeMailServices } from './contracts'

const ServicesContext = createContext<NativeMailServices | null>(null)
const CacheContext = createContext<NativeMailCache | null>(null)

export function NativeMailProvider({
  services,
  cache,
  children,
}: {
  services: NativeMailServices
  cache: NativeMailCache
  children: ReactNode
}) {
  return (
    <ServicesContext.Provider value={services}>
      <CacheContext.Provider value={cache}>
        <QueryClientProvider client={cache.client}>{children}</QueryClientProvider>
      </CacheContext.Provider>
    </ServicesContext.Provider>
  )
}

export function useNativeMailServices() {
  const services = useContext(ServicesContext)
  if (!services) throw new Error('Mail features must be inside NativeMailProvider.')
  return services
}

export function useNativeMailCache() {
  const cache = useContext(CacheContext)
  if (!cache) throw new Error('Mail queries must be inside NativeMailProvider.')
  return cache
}
