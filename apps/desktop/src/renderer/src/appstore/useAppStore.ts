import { useCallback, useEffect, useState } from 'react'
import { storeError } from './model'
import type { AppStoreServices } from './services'

const caches = new WeakMap<AppStoreServices, Map<string, unknown>>()
export function storeCache(services: AppStoreServices) {
  let cache = caches.get(services)
  if (!cache) caches.set(services, (cache = new Map()))
  return cache
}

/** Shows the last result for a key while refreshing it. Kept in memory only. */
export function useStoreResource<T>(
  services: AppStoreServices,
  key: string,
  load: (cancelled: () => boolean) => Promise<T>,
) {
  const [revision, setRevision] = useState(0)
  const [state, setState] = useState<{ key: string; busy: boolean; error?: string }>({
    key: '',
    busy: false,
  })
  const cache = storeCache(services)
  useEffect(() => {
    if (!key) return
    let cancelled = false
    setState({ key, busy: true })
    load(() => cancelled).then(
      (value) => {
        if (cancelled) return
        cache.set(key, value)
        setState({ key, busy: false })
      },
      (error) => {
        if (!cancelled) setState({ key, busy: false, error: storeError(error) })
      },
    )
    return () => {
      cancelled = true
    }
    // The key identifies the request; `load` is recreated on each render.
  }, [key, revision, cache])
  const current = state.key === key
  return {
    value: key ? (cache.get(key) as T | undefined) : undefined,
    busy: Boolean(key) && (!current || state.busy),
    error: current ? state.error : undefined,
    reload: useCallback(() => setRevision((value) => value + 1), []),
  }
}

export function useStoreConnection(services: AppStoreServices) {
  const status = useStoreResource(services, services.available ? 'connected' : '', () =>
    services.connected(),
  )
  const change = async (action: () => Promise<void>) => {
    await action()
    storeCache(services).clear()
    status.reload()
  }
  return { ...status, change }
}
