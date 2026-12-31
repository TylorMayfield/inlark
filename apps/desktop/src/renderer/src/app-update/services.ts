import type { AppUpdateServices } from './contracts'

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>

export function createAppUpdateServices(invoke: Invoke): AppUpdateServices {
  return {
    waiting: () => invoke('app_update_waiting'),
    install: () => invoke('app_update_install'),
  }
}
