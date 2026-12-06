export type DockerContainer = {
  id: string
  name: string
  image: string
  state: string
  status: string
  ports: string
}

export type DockerOverview = {
  installed: boolean
  connected: boolean
  context: string | null
  serverVersion: string | null
  message: string | null
  canOpenDesktop: boolean
  containers: DockerContainer[]
}

export type ContainerAction = 'start' | 'stop' | 'restart'

export interface DockerServices {
  available: boolean
  overview: () => Promise<DockerOverview>
  action: (context: string, id: string, action: ContainerAction) => Promise<void>
  logs: (context: string, id: string) => Promise<string>
  openDesktop: () => Promise<void>
}
