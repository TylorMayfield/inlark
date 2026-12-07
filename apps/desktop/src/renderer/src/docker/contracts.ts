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
  resources: (context: string) => Promise<DockerResources>
  remove: (context: string, targets: DockerTarget[]) => Promise<RemovalResult>
  openDesktop: () => Promise<void>
}

export type DockerImage = { id: string; name: string; size: string; containers: number | null }
export type DockerVolume = { name: string; driver: string; size: string; containers: number | null }
export type DockerResources = { images: DockerImage[]; volumes: DockerVolume[] }
export type ResourceKind = 'container' | 'image' | 'volume'
export type DockerTarget = { kind: ResourceKind; id: string }
export type CleanupItem = DockerTarget & { name: string; detail: string }
export type RemovalResult = {
  removed: DockerTarget[]
  failed: { target: DockerTarget; message: string }[]
}
