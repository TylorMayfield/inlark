import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import type { JiraQuery } from './contracts'
import { useJira } from './runtime'

const listRefresh = 2 * 60_000
const ticketRefresh = 60_000

export function useTickets(query: JiraQuery, enabled: boolean) {
  const { client, services } = useJira()
  const result = useInfiniteQuery(
    {
      queryKey: ['tickets', query],
      queryFn: ({ pageParam }) => services.tickets({ ...query, page: pageParam }),
      initialPageParam: undefined as string | undefined,
      getNextPageParam: (page) => page.next ?? undefined,
      refetchInterval: listRefresh,
      // Old results stay while typing, instead of the list flashing empty on every letter.
      placeholderData: query.view ? undefined : keepPreviousData,
      enabled,
    },
    client,
  )
  return { ...result, tickets: result.data?.pages.flatMap((page) => page.tickets) }
}

export function useTicket(key: string) {
  const { client, services } = useJira()
  return useQuery(
    {
      queryKey: ['ticket', key],
      queryFn: () => services.ticket(key),
      refetchInterval: ticketRefresh,
    },
    client,
  )
}

export function useTransitions(key: string) {
  const { client, services } = useJira()
  return useQuery(
    { queryKey: ['transitions', key], queryFn: () => services.transitions(key) },
    client,
  )
}

export function useComments(key: string) {
  const { client, services } = useJira()
  return useInfiniteQuery(
    {
      queryKey: ['comments', key],
      queryFn: ({ pageParam }) => services.comments(key, pageParam),
      initialPageParam: 0,
      getNextPageParam: (page) => page.next ?? undefined,
      refetchInterval: ticketRefresh,
    },
    client,
  )
}
