import type { LocalToolServices, LocalToolStatus } from './contracts'

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>

export function createLocalToolServices(invoke: Invoke, available: boolean): LocalToolServices {
  return {
    available,
    check: (updates) => invoke<LocalToolStatus[]>('local_tools_status', { updates }),
    manage: (tool) => invoke('local_tool_manage', { tool }),
    guide: (tool) =>
      invoke('open_mail_link', {
        url:
          tool === 'git'
            ? 'https://git-scm.com/downloads'
            : tool === 'docker'
              ? 'https://docs.docker.com/get-started/get-docker/'
              : 'https://developers.openai.com/codex/cli/',
      }),
  }
}
