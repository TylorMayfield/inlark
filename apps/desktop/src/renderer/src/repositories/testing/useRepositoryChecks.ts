import type { CheckConfiguration, CheckEnvironment, CheckRun } from '@inlark/core'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRepositoryCache, useRepositoryServices } from '../runtime'
import { repositoryError } from '../presentation'

export function useRepositoryChecks(repositoryId: string) {
  const services = useRepositoryServices().checks
  const cache = useRepositoryCache()
  const [environment, setEnvironment] = useState<CheckEnvironment | undefined>(() =>
    cache.peek(repositoryId, 'environment'),
  )
  const [runs, setRuns] = useState<CheckRun[] | undefined>(() => cache.peek(repositoryId, 'runs'))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const active = useRef(true),
    pending = useRef(false),
    epoch = useRef(0)
  const refresh = useCallback(
    async (force = true) => {
      const request = ++epoch.current
      if (force)
        await Promise.all([
          cache.invalidate(repositoryId, 'environment'),
          cache.invalidate(repositoryId, 'runs'),
        ])
      const [env, history] = await Promise.allSettled([
        services.environment(repositoryId),
        services.runs(repositoryId),
      ])
      if (!active.current || request !== epoch.current) return
      if (env.status === 'fulfilled') {
        setEnvironment(env.value)
      }
      if (history.status === 'fulfilled') {
        setRuns(history.value)
      }
      const failed = [env, history].find((r) => r.status === 'rejected')
      if (failed?.status === 'rejected')
        setError(repositoryError(failed.reason, 'Could not load project checks. Try refreshing.'))
      else setError('')
    },
    [repositoryId, services, cache],
  )
  useEffect(() => {
    active.current = true
    void refresh(false)
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden' && !pending.current)
        void services.runs(repositoryId).then(
          (next) => {
            if (active.current) {
              setRuns(next)
            }
          },
          () => {},
        )
    }, 2000)
    return () => {
      active.current = false
      epoch.current++
      window.clearInterval(timer)
    }
  }, [refresh, repositoryId, services])
  async function perform<T>(job: () => Promise<T>) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const value = await job()
      await refresh()
      return value
    } catch (cause) {
      if (active.current)
        setError(repositoryError(cause, 'This check operation could not finish. Try again.'))
    } finally {
      pending.current = false
      if (active.current) setBusy(false)
    }
  }
  return {
    environment,
    runs,
    error,
    busy,
    refresh,
    start: (id: string) => perform(() => services.start(repositoryId, id)),
    cancel: (id: string) => perform(() => services.cancel(repositoryId, id)),
    scaffold: () => perform(() => services.scaffold(repositoryId)),
    configure: (configuration: CheckConfiguration) =>
      perform(async () => {
        await services.configure(repositoryId, configuration)
        return true
      }),
  }
}
