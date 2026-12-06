import { createContext, useContext, type ReactNode } from 'react'
import type { RepositoryServices } from './contracts'

const RepositoryContext = createContext<RepositoryServices | null>(null)

export function RepositoryProvider({
  services,
  children,
}: {
  services: RepositoryServices
  children: ReactNode
}) {
  return <RepositoryContext.Provider value={services}>{children}</RepositoryContext.Provider>
}

export function useRepositoryServices(): RepositoryServices {
  const services = useContext(RepositoryContext)
  if (!services) throw new Error('Repository features require RepositoryProvider.')
  return services
}
