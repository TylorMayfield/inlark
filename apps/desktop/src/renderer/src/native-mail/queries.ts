import { useQuery } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { nativeMailRefreshInterval } from '../native-mail-cache'
import { useRemoteResource } from '../use-remote-resource'
import { useNativeMailCache } from './runtime'

export type RemoteResult<T> = { key: string; value?: T; error?: true; errorMessage?: string }
export type CachedRemoteResult<T> = {
  value?: T
  error: boolean
  errorMessage?: string
  fetching: boolean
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
): CachedRemoteResult<T> {
  const cache = useNativeMailCache()
  useSyncExternalStore(cache.changes.subscribe, cache.changes.getSnapshot)
  const query = useQuery({
    queryKey,
    queryFn: run,
    enabled,
    refetchInterval: poll ? nativeMailRefreshInterval : false,
    refetchIntervalInBackground: false,
    initialData: fallback,
    // Saved data stays visible, but is always stale so the requested query loads at once.
    initialDataUpdatedAt: fallback && 0,
  })
  const error: unknown = query.error
  return {
    value: cache.changes.project(queryKey, query.data),
    error: query.isError,
    errorMessage:
      typeof error === 'string' ? error : error instanceof Error ? error.message : undefined,
    fetching: query.isFetching,
    updatedAt: query.dataUpdatedAt,
    fetchedCount: listLength(query.data),
    endsList: listEnds(query.data),
  }
}

export function useRemote<T>(key: string, run: () => Promise<T>, scope = key): RemoteResult<T> {
  return useRemoteResource(key, run, scope)
}
