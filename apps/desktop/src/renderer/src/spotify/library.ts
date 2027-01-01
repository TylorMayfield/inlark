import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import type { SpotifyList } from './contracts'
import { spotifyProblem } from './model'
import { useSpotifyContext } from './runtime'

const accountKey = ['account']
const libraryKey = ['library']
const fresh = 5 * 60_000

export function useSpotifyAccount() {
  const { services, client } = useSpotifyContext()
  return useQuery(
    { queryKey: accountKey, queryFn: services.account, staleTime: Number.POSITIVE_INFINITY },
    client,
  )
}

/** Connects or disconnects the account. Connecting waits for the browser, for up to five minutes. */
export function useSpotifySignIn() {
  const { services, client } = useSpotifyContext()
  const forget = () => client.removeQueries({ queryKey: libraryKey })
  const connect = useMutation(
    {
      networkMode: 'always',
      mutationFn: (clientId: string | undefined) => services.connect(clientId),
      onSuccess: (account) => {
        forget()
        client.setQueryData(accountKey, account)
      },
    },
    client,
  )
  const disconnect = useMutation(
    {
      networkMode: 'always',
      mutationFn: () => services.disconnect(),
      onSuccess: () => {
        forget()
        client.setQueryData(accountKey, 'none')
      },
    },
    client,
  )
  const problem = connect.error ? spotifyProblem(connect.error) : null
  return {
    connect,
    disconnect,
    cancel: () => void services.cancelConnect().catch(() => {}),
    /** Nothing when the person stopped it themselves. */
    problem: problem && problem.kind !== 'cancelled' ? problem.message : '',
  }
}

function useLibraryQuery<T>(key: readonly string[], read: () => Promise<T>, enabled: boolean) {
  const { client } = useSpotifyContext()
  return useQuery(
    {
      queryKey: [...libraryKey, ...key],
      queryFn: async () => {
        try {
          return await read()
        } catch (cause) {
          // Shows the way to connect again instead of this answer.
          if (spotifyProblem(cause).kind === 'signIn')
            void client.invalidateQueries({ queryKey: accountKey })
          throw cause
        }
      },
      enabled,
      staleTime: fresh,
      // Results stay while the next letter is looked up, so the list doesn't blink.
      placeholderData: key[0] === 'search' ? keepPreviousData : undefined,
    },
    client,
  )
}

export function useSpotifyList(list: SpotifyList, enabled: boolean) {
  const { services } = useSpotifyContext()
  return useLibraryQuery(['list', list], () => services.list(list), enabled)
}

/** Searches once typing pauses. `settled` is whether the results are for what is typed now. */
export function useSpotifySearch(text: string, enabled: boolean) {
  const { services } = useSpotifyContext()
  const typed = text.trim()
  const [asked, setAsked] = useState(typed)
  useEffect(() => {
    const timer = setTimeout(() => setAsked(typed), typed ? 250 : 0)
    return () => clearTimeout(timer)
  }, [typed])
  const results = useLibraryQuery(
    ['search', asked],
    () => services.search(asked),
    enabled && !!typed && !!asked,
  )
  return { results, settled: asked === typed && results.isSuccess && !results.isPlaceholderData }
}

export function useSpotifyEpisodes(show: string) {
  const { services } = useSpotifyContext()
  return useLibraryQuery(['episodes', show], () => services.episodes(show), true)
}
