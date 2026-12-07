import type { CheckConfiguration, CheckEnvironment, CheckRun } from '@inlark/core'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRepositoryServices } from '../runtime'
import { repositoryError } from '../presentation'

const cached = new Map<string, { environment?: CheckEnvironment; runs?: CheckRun[] }>()
function remember(id: string, value: { environment?: CheckEnvironment; runs?: CheckRun[] }) {
  const previous = cached.get(id)
  cached.delete(id)
  cached.set(id, { ...previous, ...value })
  while (cached.size > 3) cached.delete(cached.keys().next().value!)
}

export function useRepositoryChecks(repositoryId: string) {
  const services = useRepositoryServices().checks
  const [environment, setEnvironment] = useState<CheckEnvironment | undefined>(
    () => cached.get(repositoryId)?.environment,
  )
  const [runs, setRuns] = useState<CheckRun[] | undefined>(() => cached.get(repositoryId)?.runs)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const active = useRef(true),
    pending = useRef(false),
    epoch = useRef(0)
  const refresh = useCallback(async () => {
    const request = ++epoch.current
    const [env, history] = await Promise.allSettled([
      services.environment(repositoryId),
      services.runs(repositoryId),
    ])
    if (!active.current || request !== epoch.current) return
    if (env.status === 'fulfilled') {
      setEnvironment(env.value)
      remember(repositoryId, { environment: env.value })
    }
    if (history.status === 'fulfilled') {
      setRuns(history.value)
      remember(repositoryId, { runs: history.value })
    }
    const failed = [env, history].find((r) => r.status === 'rejected')
    if (failed?.status === 'rejected')
      setError(repositoryError(failed.reason, 'Could not load project checks. Try refreshing.'))
    else setError('')
  }, [repositoryId, services])
  useEffect(() => {
    active.current = true
    void refresh()
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden' && !pending.current)
        void services.runs(repositoryId).then(
          (next) => {
            if (active.current) {
              setRuns(next)
              remember(repositoryId, { runs: next })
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
