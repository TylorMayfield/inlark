import type { ZephyrServices } from './contracts'

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>

export function createZephyrServices(invoke: Invoke): ZephyrServices {
  return {
    status: () => invoke('zephyr_status'),
    connect: (token) => invoke('zephyr_connect', { token }),
    disconnect: () => invoke('zephyr_disconnect'),
    projects: () => invoke('zephyr_projects'),
    mine: (projects) => invoke('zephyr_mine', { projects }),
    cycles: (projects) => invoke('zephyr_cycles', { projects }),
    cycle: (key) => invoke('zephyr_cycle', { key }),
    library: (projects) => invoke('zephyr_library', { projects }),
    case: (key) => invoke('zephyr_case', { key }),
    test: (id) => invoke('zephyr_test', { id }),
    result: (id, status) => invoke('zephyr_result', { id, status }),
    comment: (id, text) => invoke('zephyr_comment', { id, text }),
    steps: (id, changes) => invoke('zephyr_steps', { id, changes }),
    open: (url) => invoke('open_mail_link', { url }),
  }
}
