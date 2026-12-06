export type LocalTool = 'git' | 'codex' | 'docker'

export type LocalToolStatus = {
  tool: LocalTool
  installed: boolean
  version: string | null
  path: string | null
  latestVersion: string | null
  updateAvailable: boolean | null
  updateError: string | null
  error: string | null
  manager: string
  actionLabel: string
  actionHint: string
}

export interface LocalToolServices {
  available: boolean
  check: (updates: boolean) => Promise<LocalToolStatus[]>
  manage: (tool: LocalTool) => Promise<{ status: LocalToolStatus; message: string }>
  guide: (tool: LocalTool) => Promise<void>
}
