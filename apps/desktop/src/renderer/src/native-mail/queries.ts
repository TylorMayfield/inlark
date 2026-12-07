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
}

export function useCachedRemote<T>(
  queryKey: readonly unknown[],
  run: () => Promise<T>,
  enabled = true,
  poll = false,
): CachedRemoteResult<T> {
  const cache = useNativeMailCache()
  useSyncExternalStore(cache.changes.subscribe, cache.changes.getSnapshot)
  const query = useQuery({
    queryKey,
    queryFn: run,
    enabled,
    refetchInterval: poll ? nativeMailRefreshInterval : false,
    refetchIntervalInBackground: false,
  })
  const error: unknown = query.error
  return {
    value: cache.changes.project(queryKey, query.data),
    error: query.isError,
    errorMessage:
      typeof error === 'string' ? error : error instanceof Error ? error.message : undefined,
    fetching: query.isFetching,
    updatedAt: query.dataUpdatedAt,
  }
}

export function useRemote<T>(key: string, run: () => Promise<T>, scope = key): RemoteResult<T> {
  return useRemoteResource(key, run, scope)
}
