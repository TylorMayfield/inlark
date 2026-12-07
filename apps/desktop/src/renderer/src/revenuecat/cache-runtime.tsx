import { createContext, useContext } from 'react'
import { useQuery } from '@tanstack/react-query'
import { revenueError } from './model'
import { RevenueCache, revenueRefreshInterval } from './cache'

export const RevenueCacheContext = createContext<RevenueCache | null>(null)
export function useRevenueCache() {
  const cache = useContext(RevenueCacheContext)
  if (!cache) throw new Error('RevenueCat data requires RevenueCatProvider.')
  return cache
}

export function useRevenueResource<T>(
  key: readonly unknown[] | null,
  load: (signal: AbortSignal) => Promise<T>,
  poll = true,
) {
  const cache = useRevenueCache()
  const query = useQuery(
    {
      queryKey: key ?? ['revenuecat-disabled'],
      queryFn: ({ signal }) => load(signal),
      enabled: !!key,
      refetchInterval: poll ? revenueRefreshInterval : false,
      refetchIntervalInBackground: false,
    },
    cache.client,
  )
  return {
    value: key ? query.data : undefined,
    busy: !!key && query.isFetching,
    error: key && query.error ? revenueError(query.error) : undefined,
    updatedAt: query.dataUpdatedAt,
    reload: () => {
      if (key) void query.refetch()
    },
  }
}
