import type { DockerOverview, DockerServices } from './contracts'

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>

export function createDockerServices(invoke: Invoke, available: boolean): DockerServices {
  return {
    available,
    overview: () => invoke<DockerOverview>('docker_overview'),
    action: (context, id, action) => invoke('docker_container_action', { context, id, action }),
    logs: (context, id) => invoke<string>('docker_container_logs', { context, id }),
    openDesktop: () => invoke('docker_open_desktop'),
  }
}
