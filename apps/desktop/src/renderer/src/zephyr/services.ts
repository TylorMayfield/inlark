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
    picture: async (src) =>
      new Uint8Array(await invoke<ArrayBuffer | number[]>('zephyr_picture', { src })),
    result: (id, status) => invoke('zephyr_result', { id, status }),
    comment: (id, text) => invoke('zephyr_comment', { id, text }),
    steps: (id, changes) => invoke('zephyr_steps', { id, changes }),
    recent: (projects) => invoke('zephyr_recent', { projects }),
    options: (project, form) => invoke('zephyr_options', { project, form }),
    createCase: (project, change) => invoke('zephyr_create_case', { project, change }),
    saveCase: (key, revision, change) => invoke('zephyr_save_case', { key, revision, change }),
    createCycle: (draft) => invoke('zephyr_create_cycle', { draft }),
    plan: (cycle, test, assign) => invoke('zephyr_plan', { cycle, case: test, assign }),
    logRun: (draft) => invoke('zephyr_log_run', { draft }),
    open: (url) => invoke('open_mail_link', { url }),
  }
}
