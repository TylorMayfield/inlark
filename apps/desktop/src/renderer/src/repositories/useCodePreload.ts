import type { Repository } from '@inlark/core'
import { useEffect, useMemo } from 'react'
import type { QaApp } from './testing/qa-hub-model'
import type { RepositoryServices } from './contracts'
import type { RepositoryCache } from './cache'
import { useRepositoryCache, useRepositoryServices } from './runtime'
import { loadCachedQaSnapshot } from '../qa/useQaPortfolio'

/** Preload two apps at a time; do not discover devices, fetch media or run checks. */
export async function preloadCode(
  cache: RepositoryCache,
  services: RepositoryServices,
  apps: QaApp[],
  active: () => boolean = () => true,
) {
  let cursor = 0
  await Promise.all(
    Array.from({ length: Math.min(2, apps.length) }, async () => {
      while (cursor < apps.length && active()) {
        const app = apps[cursor++]!
        try {
          await cache.background(() => loadCachedQaSnapshot(cache, services, app), active)
        } catch {
          // Opening a view supplies its normal retry controls if preloading fails.
        }
      }
    }),
  )
}

export function useCodePreload(
  projects: { id: string; name: string; repositories?: Repository[] }[] | undefined,
  preferredId?: string,
  enabled = true,
) {
  const cache = useRepositoryCache()
  const services = useRepositoryServices()
  const apps = useMemo(() => {
    const linked = (projects ?? []).flatMap((project) =>
      (project.repositories ?? []).map((repository) => ({
        repository,
        projectId: project.id,
        projectName: project.name,
      })),
    )
    return [...new Map(linked.map((app) => [app.repository.id, app])).values()]
      .sort(
        (a, b) => Number(b.repository.id === preferredId) - Number(a.repository.id === preferredId),
      )
      .slice(0, 8)
  }, [projects, preferredId])
  useEffect(() => {
    if (!enabled || !services.available || !apps.length) return
    let active = true
    const start = () => {
      if (document.visibilityState !== 'hidden')
        void preloadCode(
          cache,
          services,
          apps,
          () => active && document.visibilityState !== 'hidden',
        )
    }
    const idle = typeof window.requestIdleCallback === 'function'
    const timer = idle
      ? window.requestIdleCallback(start, { timeout: 3000 })
      : window.setTimeout(start, 1000)
    return () => {
      active = false
      if (idle) window.cancelIdleCallback(timer)
      else window.clearTimeout(timer)
    }
  }, [apps, services, cache, enabled])
}

export async function preloadRepository(services: RepositoryServices, repositoryId: string) {
  await Promise.allSettled([
    services.local.status(repositoryId),
    services.tasks.list(repositoryId),
    services.dependenciesSaved(repositoryId),
  ])
}
