import type { MaestroAppStatus } from '@inlark/core'

export function maestroAppBlocker(status: MaestroAppStatus): string {
  return status.apps.some((app) => !app.installed)
    ? 'Install the missing test app on this device before running these flows.'
    : ''
}
