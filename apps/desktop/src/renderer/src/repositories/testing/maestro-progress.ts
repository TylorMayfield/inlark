import type { CheckRun } from '@inlark/core'
import { checkActive } from './model'

export function maestroProgress(run: CheckRun) {
  const phase = run.maestro?.phase
  if (run.maestro?.platform !== 'android' || !phase) return null
  const current = phase === 'testing' ? 2 : phase === 'installing' ? 1 : 0
  const active = checkActive(run.state)
  const stopped = run.state === 'cancelled' || run.state === 'interrupted'
  const label =
    run.state === 'cancelling'
      ? 'Stopping…'
      : run.state === 'passed'
        ? 'Completed'
        : stopped
          ? 'Stopped'
          : active
            ? phase === 'preparing'
              ? 'Preparing background runner…'
              : ['Building latest app…', 'Installing on device…', 'Running tests…'][current]!
            : ['Build failed', 'Installation failed', 'Tests finished'][current]!
  return {
    label,
    steps: ['Build', 'Install', 'Test'].map((title, index) => ({
      title,
      state:
        run.state === 'passed' || index < current
          ? 'done'
          : index > current
            ? 'pending'
            : stopped
              ? 'stopped'
              : active
                ? 'active'
                : 'failed',
    })),
  }
}
