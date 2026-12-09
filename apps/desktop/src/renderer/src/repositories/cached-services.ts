import type { LocalRepositoryStatus } from '@inlark/core'
import type { RepositoryServices } from './contracts'
import { RepositoryCache } from './cache'

export function cachedRepositoryServices(
  source: RepositoryServices,
  cache: RepositoryCache,
): RepositoryServices {
  async function mutate<T>(id: string, work: () => Promise<T>, status = false): Promise<T> {
    await cache.invalidate(id)
    try {
      const result = await work()
      await cache.invalidate(id)
      if (status) cache.write(id, 'status', result)
      return result
    } catch (cause) {
      await cache.invalidate(id)
      throw cause
    }
  }
  return {
    ...source,
    local: {
      ...source.local,
      status: async (id) => {
        const previous = cache.peek<LocalRepositoryStatus | null>(id, 'status')
        const next = await cache.read(id, 'status', () => source.local.status(id))
        if (
          previous !== undefined &&
          (previous?.path !== next?.path ||
            previous?.branch !== next?.branch ||
            previous?.head !== next?.head)
        ) {
          // A branch/checkout change invalidates evidence and dependency metadata, too.
          await Promise.all(
            (['environment', 'flows', 'screens', 'scan', 'dependencies'] as const).map((kind) =>
              cache.invalidate(id, kind),
            ),
          )
          await Promise.all(
            (['qa-summary', 'qa-full'] as const).map((kind) =>
              cache.client.invalidateQueries({
                queryKey: cache.key(id, kind),
                refetchType: 'none',
              }),
            ),
          )
        }
        return next
      },
      clone: (repository, parent, progress) =>
        mutate(repository.id, () => source.local.clone(repository, parent, progress), true),
      attach: (repository, path) =>
        mutate(repository.id, () => source.local.attach(repository, path), true),
      stage: (id, paths, staged, index) =>
        mutate(id, () => source.local.stage(id, paths, staged, index), true),
      commit: (id, commit) => mutate(id, () => source.local.commit(id, commit), true),
      createBranch: (id, name) => mutate(id, () => source.local.createBranch(id, name), true),
      switchBranch: (id, name) => mutate(id, () => source.local.switchBranch(id, name), true),
      fetch: (id) => mutate(id, () => source.local.fetch(id), true),
      pull: (id) => mutate(id, () => source.local.pull(id), true),
      push: (id, head, branch) => mutate(id, () => source.local.push(id, head, branch), true),
    },
    tasks: {
      ...source.tasks,
      list: (id) => cache.read(id, 'tasks', () => source.tasks.list(id)),
      create: (id, draft) => mutate(id, () => source.tasks.create(id, draft)),
      start: (id, taskId, images) => mutate(id, () => source.tasks.start(id, taskId, images)),
      reply: (id, taskId, message, images) =>
        mutate(id, () => source.tasks.reply(id, taskId, message, images)),
    },
    checks: {
      ...source.checks,
      environment: (id) => cache.read(id, 'environment', () => source.checks.environment(id)),
      runs: (id) => cache.read(id, 'runs', () => source.checks.runs(id)),
      screens: (id) => cache.read(id, 'screens', () => source.checks.screens(id)),
      scan: (id) => cache.read(id, 'scan', () => source.checks.scan(id)),
      configure: (id, configuration) =>
        mutate(id, () => source.checks.configure(id, configuration)),
      scaffold: (id) => mutate(id, () => source.checks.scaffold(id)),
      start: (id, profile) => mutate(id, () => source.checks.start(id, profile)),
      cancel: (id, run) => mutate(id, () => source.checks.cancel(id, run)),
    },
    flows: {
      ...source.flows,
      list: (id) => cache.read(id, 'flows', () => source.flows.list(id)),
      maestroEnvironment: (id) =>
        cache.read(id, 'maestro', () => source.flows.maestroEnvironment(id)),
      createMaestroDevice: (id, request, output) =>
        mutate(id, () => source.flows.createMaestroDevice(id, request, output)),
      installMaestroApp: (id, request, output) =>
        mutate(id, () => source.flows.installMaestroApp(id, request, output)),
      runMaestro: (id, request) => mutate(id, () => source.flows.runMaestro(id, request)),
      runProbes: (id, request) => mutate(id, () => source.flows.runProbes(id, request)),
    },
    dependenciesSaved: (id) => cache.read(id, 'dependencies', () => source.dependenciesSaved(id)),
    dependencies: async (id) => {
      const generation = cache.generation(id)
      const report = await source.dependencies(id)
      const changed = () =>
        new Error('The repository changed during this dependency check. Check again to refresh it.')
      if (generation !== cache.generation(id)) throw changed()
      const publication = await cache.invalidate(id, 'dependencies')
      if (publication !== cache.generation(id)) throw changed()
      cache.write(id, 'dependencies', report)
      return report
    },
  }
}
