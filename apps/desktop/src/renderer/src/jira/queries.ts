import { keepPreviousData, useInfiniteQuery, useQueries, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import type { JiraQuery } from './contracts'
import { refreshOptions } from './model'
import { useJira } from './runtime'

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
  const { client, services, refresh } = useJira()
  const result = useInfiniteQuery(
    {
      queryKey: ['tickets', query],
      queryFn: ({ pageParam }) => services.tickets({ ...query, page: pageParam }),
      initialPageParam: undefined as string | undefined,
      getNextPageParam: (page) => page.next ?? undefined,
      ...refreshOptions(refresh),
      // Old results stay while typing, instead of the list flashing empty on every letter.
      placeholderData: query.text === undefined ? undefined : keepPreviousData,
      enabled,
    },
    client,
  )
  return { ...result, tickets: result.data?.pages.flatMap((page) => page.tickets) }
}

export function useTicket(key: string) {
  const { client, services, refresh } = useJira()
  return useQuery(
    {
      queryKey: ['ticket', key],
      queryFn: () => services.ticket(key),
      ...refreshOptions(refresh),
    },
    client,
  )
}

/** Where a ticket's code is. Also for screens outside Jira that know the ticket's id. */
export function useBranches(id: string | undefined) {
  const { client, services, refresh } = useJira()
  return useQuery(
    {
      queryKey: ['branches', id],
      queryFn: () => services.branches(id!),
      ...refreshOptions(refresh),
      enabled: !!id,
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
  const { client, services, refresh } = useJira()
  return useInfiniteQuery(
    {
      queryKey: ['comments', key],
      queryFn: ({ pageParam }) => services.comments(key, pageParam),
      initialPageParam: 0,
      getNextPageParam: (page) => page.next ?? undefined,
      ...refreshOptions(refresh),
    },
    client,
  )
}

export function useBoards(text: string) {
  const { client, services } = useJira()
  const result = useInfiniteQuery(
    {
      queryKey: ['boards', text],
      queryFn: ({ pageParam }) => services.boards(text, pageParam),
      initialPageParam: 0,
      getNextPageParam: (page) => page.next ?? undefined,
      staleTime: 5 * 60_000,
      placeholderData: keepPreviousData,
    },
    client,
  )
  return { ...result, boards: result.data?.pages.flatMap((page) => page.boards) }
}

/** Boards of the projects the person works in. Undefined until all of them are known. */
export function useProjectBoards(projects: string[] | undefined) {
  const { client, services } = useJira()
  const results = useQueries(
    {
      queries: (projects ?? []).map((project) => ({
        queryKey: ['boards', '', project],
        queryFn: () => services.boards('', 0, project),
        staleTime: 5 * 60_000,
      })),
    },
    client,
  )
  if (!projects || results.some((result) => result.isPending)) return undefined
  return results.flatMap((result) => result.data?.boards ?? [])
}

export function useBoard(id: string | undefined) {
  const { client, services } = useJira()
  return useQuery(
    {
      queryKey: ['board', id],
      queryFn: () => services.board(id!),
      staleTime: 5 * 60_000,
      enabled: !!id,
    },
    client,
  )
}

export function useTeams() {
  const { client, services } = useJira()
  return useQuery({ queryKey: ['teams'], queryFn: services.teams, staleTime: 10 * 60_000 }, client)
}

export function useReleases() {
  const { client, services } = useJira()
  return useQuery(
    { queryKey: ['releases'], queryFn: services.releases, staleTime: 5 * 60_000 },
    client,
  )
}

/** Releases of any age by name, for those the list above doesn't reach. */
export function useReleaseNames(text: string) {
  const { client, services } = useJira()
  return useQuery(
    {
      queryKey: ['release-names', text],
      queryFn: () => services.releaseNames(text),
      staleTime: 5 * 60_000,
      placeholderData: keepPreviousData,
      enabled: !!text,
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
