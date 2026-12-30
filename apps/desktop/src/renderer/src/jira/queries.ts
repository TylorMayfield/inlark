import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import type { JiraQuery } from './contracts'
import { useJira } from './runtime'

const listRefresh = 2 * 60_000
const ticketRefresh = 60_000

/** Waits for a pause in typing, but clears at once. */
export function useSettled(value: string, delay = 300) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), value ? delay : 0)
    return () => clearTimeout(timer)
  }, [value, delay])
  return value ? settled : ''
}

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

export function useRelations(enabled: boolean) {
  const { client, services } = useJira()
  return useQuery(
    { queryKey: ['relations'], queryFn: services.relations, staleTime: Infinity, enabled },
    client,
  )
}

export function useLabels(text: string) {
  const { client, services } = useJira()
  return useQuery(
    { queryKey: ['labels', text], queryFn: () => services.labels(text), staleTime: 5 * 60_000 },
    client,
  )
}
