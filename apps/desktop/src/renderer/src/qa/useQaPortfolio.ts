import { useCallback, useEffect, useRef, useState } from 'react'
import type { RepositoryServices } from '../repositories/contracts'
import { useRepositoryCache, useRepositoryServices } from '../repositories/runtime'
import type { RepositoryCache } from '../repositories/cache'
import { repositoryError } from '../repositories/presentation'
import type { QaApp, QaSnapshot } from '../repositories/testing/qa-hub-model'

export async function loadQaSnapshot(
  services: RepositoryServices,
  app: QaApp,
  includeMaestro = true,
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
  const [environment, catalog, screens, maestro, scan] = await Promise.allSettled([
    services.checks.environment(id),
    services.flows.list(id),
    services.checks.screens(id),
    includeMaestro ? services.flows.maestroEnvironment(id) : Promise.resolve(undefined),
    services.checks.scan(id),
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
  if (scan.status === 'fulfilled') snapshot.scan = scan.value
  else
    snapshot.errors.push(
      repositoryError(scan.reason, 'Screens could not be scanned. Refresh to try again.'),
    )
  return snapshot
}

export function loadCachedQaSnapshot(
  cache: RepositoryCache,
  services: RepositoryServices,
  app: QaApp,
  includeMaestro = false,
) {
  return cache
    .read(app.repository.id, includeMaestro ? 'qa-full' : 'qa-summary', () =>
      loadQaSnapshot(services, app, includeMaestro),
    )
    .then((snapshot) => ({ ...snapshot, app }))
}

export function useQaPortfolio(apps: QaApp[], includeMaestro = true) {
  const services = useRepositoryServices()
  const cache = useRepositoryCache()
  const initial = useCallback(
    () =>
      apps.map((app) => {
        const saved =
          cache.peek<QaSnapshot>(app.repository.id, includeMaestro ? 'qa-full' : 'qa-summary') ??
          cache.peek<QaSnapshot>(app.repository.id, 'qa-summary')
        return saved
          ? { ...saved, app }
          : { app, runs: [], screens: [], tasks: [], errors: [], loading: true }
      }),
    [apps, cache, includeMaestro],
  )
  const [snapshots, setSnapshots] = useState<QaSnapshot[]>(initial)
  const [refreshing, setRefreshing] = useState(false)
  const generation = useRef(0)
  const pending = useRef<Promise<void> | null>(null)
  const refresh = useCallback(
    async function refresh(force = true): Promise<void> {
      const request = generation.current
      if (pending.current) {
        await pending.current
        if (force && generation.current === request) await refresh()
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
                if (generation.current !== request) return
                if (force) await cache.invalidate(app.repository.id)
                let next: QaSnapshot
                try {
                  if (includeMaestro) {
                    const summary = await loadCachedQaSnapshot(cache, services, app)
                    if (generation.current !== request) return
                    setSnapshots((previous) =>
                      previous.map((item) =>
                        item.app.repository.id === app.repository.id
                          ? { ...summary, maestro: item.maestro }
                          : item,
                      ),
                    )
                  }
                  next = await loadCachedQaSnapshot(cache, services, app, includeMaestro)
                } catch {
                  // A mutation can cancel an obsolete snapshot; retain the last useful view.
                  if (generation.current !== request) return
                  setSnapshots((previous) =>
                    previous.map((item) =>
                      item.app.repository.id === app.repository.id
                        ? {
                            ...item,
                            loading: false,
                            errors: ['QA evidence changed while loading. Refresh to try again.'],
                          }
                        : item,
                    ),
                  )
                  continue
                }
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
    [apps, services, cache, includeMaestro],
  )
  useEffect(() => {
    generation.current++
    pending.current = null
    setSnapshots(initial())
    void refresh(false)
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden' && !pending.current) void refresh(false)
    }, 10000)
    return () => {
      generation.current++
      window.clearInterval(timer)
    }
  }, [initial, refresh])
  const ids = new Set(apps.map((app) => app.repository.id))
  return {
    snapshots: snapshots.filter((snapshot) => ids.has(snapshot.app.repository.id)),
    refreshing,
    refresh,
  }
}
