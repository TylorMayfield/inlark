import { infiniteQueryOptions, useInfiniteQuery } from '@tanstack/react-query'
import type { RevenuePage } from './contracts'
import { revenueError } from './model'
import { revenueRefreshInterval } from './cache'
import { useRevenueCache } from './cache-runtime'

export function revenuePageOptions<T>(
  key: readonly unknown[] | null,
  load: (cursor?: string) => Promise<RevenuePage<T>>,
) {
  return infiniteQueryOptions({
    queryKey: key ?? ['revenuecat-pages-disabled'],
    queryFn: ({ pageParam, signal }) => {
      if (signal.aborted) throw new Error('RevenueCat loading was cancelled.')
      return load(pageParam)
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: !!key,
    refetchInterval: revenueRefreshInterval,
    refetchIntervalInBackground: false,
  })
}

/** Pages share a stable connection/project/search key, including when a view unmounts. */
export function useRevenuePage<T extends { id: string }>(
  key: readonly unknown[] | null,
  load: (cursor?: string) => Promise<RevenuePage<T>>,
) {
  const cache = useRevenueCache()
  const query = useInfiniteQuery(revenuePageOptions(key, load), cache.client)
  const pages = key ? query.data?.pages : undefined
  const items = [
    ...new Map((pages ?? []).flatMap((page) => page.items).map((item) => [item.id, item])).values(),
  ]
  const reload = () => {
    if (key) void query.refetch()
  }
  const more = () => {
    if (key && query.hasNextPage && !query.isFetching) void query.fetchNextPage()
  }
  return {
    items,
    next: pages?.at(-1)?.nextCursor,
    keyKind: pages?.[0]?.keyKind,
    checkedAt: pages ? query.dataUpdatedAt : undefined,
    busy: !!key && query.isFetching,
    error: key && query.error ? revenueError(query.error) : undefined,
    more,
    reload,
    retry: query.isFetchNextPageError ? more : reload,
  }
}
