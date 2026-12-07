import { useCallback, useEffect, useRef, useState } from 'react'
import type { RepositoryServices } from '../repositories/contracts'
import { useRepositoryServices } from '../repositories/runtime'
import { repositoryError } from '../repositories/presentation'
import type { QaApp, QaSnapshot } from '../repositories/testing/qa-hub-model'

export async function loadQaSnapshot(
  services: RepositoryServices,
  app: QaApp,
): Promise<QaSnapshot> {
  const id = app.repository.id
  const snapshot: QaSnapshot = { app, runs: [], screens: [], tasks: [], errors: [], loading: false }
  const [local, runs, tasks] = await Promise.allSettled([
    services.local.status(id),
    services.checks.runs(id),
    services.tasks.list(id),
  ])
  if (local.status === 'fulfilled') snapshot.status = local.value
  else snapshot.errors.push(repositoryError(local.reason, 'Could not read the local checkout.'))
  if (runs.status === 'fulfilled') snapshot.runs = runs.value
  else snapshot.errors.push('Check history could not load. Refresh to try again.')
  if (tasks.status === 'fulfilled') snapshot.tasks = tasks.value
  else snapshot.errors.push('Codex task history could not load. Refresh to try again.')
  if (!snapshot.status) return snapshot
  const [environment, catalog, screens, maestro] = await Promise.allSettled([
    services.checks.environment(id),
    services.flows.list(id),
    services.checks.screens(id),
    services.flows.maestroEnvironment(id),
  ])
  if (environment.status === 'fulfilled') {
    snapshot.environment = environment.value
    if (environment.value.qaReportError) snapshot.errors.push(environment.value.qaReportError)
    if (environment.value.featureError) snapshot.errors.push(environment.value.featureError)
  } else
    snapshot.errors.push(
      repositoryError(environment.reason, 'Scans could not load. Refresh to try again.'),
    )
  if (catalog.status === 'fulfilled') {
    snapshot.catalog = catalog.value
    snapshot.errors.push(...catalog.value.warnings)
  } else
    snapshot.errors.push(
      repositoryError(catalog.reason, 'Workflow evidence could not load. Refresh to try again.'),
    )
  if (screens.status === 'fulfilled') {
    snapshot.screens = screens.value.screens
    snapshot.errors.push(...screens.value.warnings)
  } else snapshot.errors.push('Screen captures could not load. Refresh to try again.')
  if (maestro.status === 'fulfilled') snapshot.maestro = maestro.value
  else
    snapshot.errors.push(
      repositoryError(maestro.reason, 'Maestro tests could not load. Refresh to try again.'),
    )
  return snapshot
}

export function useQaPortfolio(apps: QaApp[]) {
  const services = useRepositoryServices()
  const [snapshots, setSnapshots] = useState<QaSnapshot[]>([])
  const [refreshing, setRefreshing] = useState(false)
  const generation = useRef(0)
  const pending = useRef<Promise<void> | null>(null)
  const refresh = useCallback(
    async function refresh(afterMutation = false): Promise<void> {
      const request = generation.current
      if (pending.current) {
        await pending.current
        if (afterMutation && generation.current === request) await refresh()
        return
      }
      setRefreshing(true)
      let cursor = 0
      const job = (async () => {
        try {
          await Promise.all(
            Array.from({ length: Math.min(3, apps.length) }, async () => {
              while (cursor < apps.length) {
                const app = apps[cursor++]!
                const next = await loadQaSnapshot(services, app)
                if (generation.current !== request) return
                setSnapshots((previous) =>
                  previous.map((item) =>
                    item.app.repository.id === app.repository.id ? next : item,
                  ),
                )
              }
            }),
          )
        } finally {
          if (generation.current === request) {
            pending.current = null
            setRefreshing(false)
          }
        }
      })()
      pending.current = job
      await job
    },
    [apps, services],
  )
  useEffect(() => {
    generation.current++
    pending.current = null
    setSnapshots(
      apps.map((app) => ({ app, runs: [], screens: [], tasks: [], errors: [], loading: true })),
    )
    void refresh()
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden' && !pending.current) void refresh()
    }, 10000)
    return () => {
      generation.current++
      window.clearInterval(timer)
    }
  }, [apps, refresh])
  const ids = new Set(apps.map((app) => app.repository.id))
  return {
    snapshots: snapshots.filter((snapshot) => ids.has(snapshot.app.repository.id)),
    refreshing,
    refresh,
  }
}
