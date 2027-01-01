import { QueryClient, useMutation, useQuery } from '@tanstack/react-query'
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useSavedPreference } from '../saved-preference'
import type { SpotifyAction, SpotifyItem, SpotifyServices, SpotifyState } from './contracts'
import { expected, nextLook } from './model'

const playerKey = ['player']

function useSpotifyController(services: SpotifyServices) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false, networkMode: 'always' } } }),
  )
  // Off until asked for, because the first look makes macOS ask for permission.
  const [shown, setShown] = useSavedPreference(
    'workspace',
    'spotify-player',
    false,
    (value): value is boolean => typeof value === 'boolean',
  )
  useEffect(() => {
    // Coming back may mean another song, or a change in System Settings. Only refreshes what shows.
    const look = () =>
      void client.refetchQueries({ queryKey: playerKey, type: 'active' }, { cancelRefetch: false })
    window.addEventListener('focus', look)
    return () => window.removeEventListener('focus', look)
  }, [client])
  return useMemo(() => ({ services, client, shown, setShown }), [services, client, shown, setShown])
}

const SpotifyContext = createContext<ReturnType<typeof useSpotifyController> | null>(null)

export function SpotifyProvider({
  services,
  children,
}: {
  services: SpotifyServices
  children: ReactNode
}) {
  return (
    <SpotifyContext.Provider value={useSpotifyController(services)}>
      {children}
    </SpotifyContext.Provider>
  )
}

/** Whether the player is wanted, or null where there is no Spotify to control. */
export function useSpotify() {
  return useContext(SpotifyContext)
}

export function useSpotifyContext() {
  const value = useSpotify()
  if (!value) throw new Error('The Spotify player requires SpotifyProvider.')
  return value
}

export function useSpotifyInstalled() {
  const { services, client } = useSpotifyContext()
  return useQuery({ queryKey: ['installed'], queryFn: services.installed }, client)
}

/** Follows Spotify only while something on screen shows it. */
export function useSpotifyPlayer() {
  const { services, client, shown } = useSpotifyContext()
  const control = useMutation(
    {
      networkMode: 'always',
      // One at a time, so pressing Next twice skips two songs in order.
      scope: { id: 'player' },
      mutationFn: (action: SpotifyAction | SpotifyItem) =>
        typeof action === 'object' ? services.play(action) : services.control(action),
      onMutate: async (action) => {
        // An older answer must not undo what was just pressed.
        await client.cancelQueries({ queryKey: playerKey })
        client.setQueryData<SpotifyState>(playerKey, (before) => expected(before, action))
      },
      onSuccess: (after) => client.setQueryData(playerKey, after),
      onError: () => client.invalidateQueries({ queryKey: playerKey }),
    },
    client,
  )
  const player = useQuery(
    {
      queryKey: playerKey,
      queryFn: services.player,
      enabled: shown,
      refetchInterval: ({ state }) => !control.isPending && nextLook(state.data),
    },
    client,
  )
  return { player, control }
}
