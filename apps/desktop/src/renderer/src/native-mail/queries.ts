import { friendlyError } from '@inlark/core'
import { useQuery } from '@tanstack/react-query'
import { useMemo, useSyncExternalStore } from 'react'
import { nativeMailRefreshInterval } from '../native-mail-cache'
import { useRemoteResource } from '../use-remote-resource'
import { useNativeMailCache } from './runtime'

export type RemoteResult<T> = { key: string; value?: T; error?: true; errorMessage?: string }
export type CachedRemoteResult<T> = {
  value?: T
  error: boolean
  errorMessage?: string
  fetching: boolean
  /** Loads it again, after a failure. */
  retry?: () => void
  updatedAt: number
  /** Rows the provider returned, for lists, before pending changes hid any. */
  fetchedCount?: number
  /** For lists: whether the provider's reply reached the end of the list, before pending changes. */
  endsList?: boolean
}

const listLength = (data: unknown) =>
  data && typeof data === 'object' && Array.isArray((data as { emails?: unknown }).emails)
    ? (data as { emails: unknown[] }).emails.length
    : undefined

const listEnds = (data: unknown) => {
  const list = data as { position?: unknown; total?: unknown; emails?: unknown } | undefined
  if (!list || typeof list.total !== 'number' || typeof list.position !== 'number') return undefined
  const length = listLength(data)
  return length === undefined ? undefined : list.position + length >= list.total
}

export function useCachedRemote<T>(
  queryKey: readonly unknown[],
  run: () => Promise<T>,
  enabled = true,
  poll = false,
  /** Saved data from a related query to show, and refresh, when this one has none yet. */
  fallback?: () => T | undefined,
  /** Keeps polling while the window is hidden, for mail that may need an alert. */
  inBackground = false,
  /** Whether another query's answer can stay on screen until this one arrives. */
  holds?: (queryKey: readonly unknown[]) => boolean,
): CachedRemoteResult<T> {
  const cache = useNativeMailCache()
  const pending = useSyncExternalStore(cache.changes.subscribe, cache.changes.getSnapshot)
  const query = useQuery({
    queryKey,
    queryFn: run,
    enabled,
    refetchInterval: poll ? nativeMailRefreshInterval : false,
    refetchIntervalInBackground: inBackground,
    initialData: fallback,
    // Saved data stays visible, but is always stale so the requested query loads at once.
    initialDataUpdatedAt: fallback && 0,
    placeholderData: holds
      ? // The library can't tell that a plain T is never itself a function.
        (((previous: T | undefined, from?: { queryKey: readonly unknown[] }) =>
          from && holds(from.queryKey) ? previous : undefined) as never)
      : undefined,
  })
  const error: unknown = query.error
  // Applying pending changes copies the data, so keep one copy until the data or the changes move.
  const scope = JSON.stringify(queryKey)
  const value = useMemo(
    () => cache.changes.project(queryKey, query.data),
    // The snapshot stands for the pending changes, and the scope for the key.
    [cache, pending, query.data, scope],
  )
  return {
    value,
    error: query.isError,
    errorMessage: error ? friendlyError(error, '') || undefined : undefined,
    fetching: query.isFetching,
    retry: () => void query.refetch(),
    updatedAt: query.dataUpdatedAt,
    fetchedCount: listLength(query.data),
    endsList: listEnds(query.data),
  }
}

export function useRemote<T>(key: string, run: () => Promise<T>, scope = key): RemoteResult<T> {
  return useRemoteResource(key, run, scope)
}
