import { createContext, useContext, type ReactNode } from 'react'
import type { DockerServices } from './contracts'

const DockerContext = createContext<DockerServices | null>(null)

export function DockerProvider({
  services,
  children,
}: {
  services: DockerServices
  children: ReactNode
}) {
  return <DockerContext.Provider value={services}>{children}</DockerContext.Provider>
}

export function useDockerServices() {
  const services = useContext(DockerContext)
  if (!services) throw new Error('Container management requires DockerProvider.')
  return services
}
