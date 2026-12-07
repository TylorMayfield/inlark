import type { LocalRepositoryStatus } from '@inlark/core'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRepositoryCache, useRepositoryServices } from './runtime'
import { repositoryError } from './presentation'

export function useLocalRepository(repositoryId: string) {
  const services = useRepositoryServices().local
  const cache = useRepositoryCache()
  const [status, setStatus] = useState<LocalRepositoryStatus | null | undefined>(() =>
    cache.peek(repositoryId, 'status'),
  )
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [statusError, setStatusError] = useState('')
  const [feedback, setFeedback] = useState('')
  const mounted = useRef(true)
  const pending = useRef(false)
  const epoch = useRef(0)
  const refreshPending = useRef(false)

  const refresh = useCallback(
    async (force = true) => {
      if (pending.current || refreshPending.current) return
      refreshPending.current = true
      const request = epoch.current
      try {
        if (force) await cache.invalidate(repositoryId, 'status')
        const result = await services.status(repositoryId)
        if (mounted.current && request === epoch.current) {
          setStatus((previous) =>
            JSON.stringify(previous) === JSON.stringify(result) ? previous : result,
          )
          setStatusError('')
        }
      } catch (cause) {
        if (mounted.current && request === epoch.current)
          setStatusError(
            repositoryError(cause, 'Could not read the local repository. Try refreshing.'),
          )
      } finally {
        refreshPending.current = false
      }
    },
    [services, repositoryId, cache],
  )

  useEffect(() => {
    mounted.current = true
    void refresh(false)
    const interval = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void refresh(false)
    }, 4000)
    return () => {
      mounted.current = false
      epoch.current++
      refreshPending.current = false
      window.clearInterval(interval)
    }
  }, [refresh])

  const run = useCallback(
    async (label: string, operation: () => Promise<LocalRepositoryStatus>, message: string) => {
      if (pending.current) return false
      pending.current = true
      epoch.current++
      setBusy(label)
      setError('')
      try {
        const result = await operation()
        if (mounted.current) {
          setStatus(result)
          setStatusError('')
          setFeedback(message)
        }
        return true
      } catch (cause) {
        if (mounted.current)
          setError(
            repositoryError(
              cause,
              'The repository operation could not finish. Refresh and try again.',
            ),
          )
        return false
      } finally {
        pending.current = false
        if (mounted.current) setBusy('')
      }
    },
    [],
  )

  return {
    services,
    status,
    busy,
    error: error || statusError,
    feedback,
    refresh,
    run,
    setFeedback,
  }
}
