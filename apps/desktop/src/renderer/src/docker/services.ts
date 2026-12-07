import type { DockerOverview, DockerResources, DockerServices, RemovalResult } from './contracts'

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>

export function createDockerServices(invoke: Invoke, available: boolean): DockerServices {
  return {
    available,
    overview: () => invoke<DockerOverview>('docker_overview'),
    action: (context, id, action) => invoke('docker_container_action', { context, id, action }),
    logs: (context, id) => invoke<string>('docker_container_logs', { context, id }),
    resources: (context) => invoke<DockerResources>('docker_resources', { context }),
    remove: (context, targets) => invoke<RemovalResult>('docker_remove', { context, targets }),
    openDesktop: () => invoke('docker_open_desktop'),
  }
}
