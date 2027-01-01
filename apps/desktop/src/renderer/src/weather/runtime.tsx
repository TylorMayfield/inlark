import { QueryClient, useMutation, useQuery } from '@tanstack/react-query'
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useSavedPreference } from '../saved-preference'
import type { WeatherPlace, WeatherServices } from './contracts'
import { isPlace } from './model'

const often = 20 * 60_000
/** A laptop moves, but not so often that its location is worth asking for with every look. */
const moved = 3 * 60 * 60_000
/** Older weather says more about then than now. */
const tooOld = 3 * 60 * 60_000

function useWeatherController(services: WeatherServices) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: 1, networkMode: 'always' } } }),
  )
  const [shown, setShown] = useSavedPreference(
    'workspace',
    'weather',
    true,
    (value): value is boolean => typeof value === 'boolean',
  )
  // Nowhere until the user chooses, because asking for the location makes macOS ask too.
  const [place, setPlace] = useSavedPreference<WeatherPlace | null>(
    'workspace',
    'weather-place',
    null,
    isPlace,
  )
  const locate = useMutation(
    {
      networkMode: 'always',
      mutationFn: services.locate,
      onSuccess: (found) => {
        if (found.state !== 'found') return
        const { latitude, longitude } = found
        setPlace({ kind: 'here', name: 'Your location', latitude, longitude })
        setShown(true)
      },
    },
    client,
  )
  const follows = shown && place?.kind === 'here'
  useQuery(
    {
      queryKey: ['here'],
      enabled: follows,
      staleTime: moved,
      refetchInterval: moved,
      queryFn: async () => {
        const found = await services.locate()
        if (found.state === 'found')
          // Unless a town was chosen while macOS was answering.
          setPlace((before) => {
            const same = before?.latitude === found.latitude && before.longitude === found.longitude
            return before?.kind !== 'here' || same
              ? before
              : { ...before, latitude: found.latitude, longitude: found.longitude }
          })
        return found.state
      },
    },
    client,
  )
  const weather = useQuery(
    {
      queryKey: ['weather', place?.latitude, place?.longitude],
      queryFn: () => services.forecast(place!.latitude, place!.longitude),
      enabled: shown && !!place,
      staleTime: often,
      refetchInterval: often,
    },
    client,
  )
  const { refetch } = weather
  const wanted = shown && !!place
  const updated = weather.dataUpdatedAt
  useEffect(() => {
    // Timers stop while a Mac sleeps.
    const look = () => {
      if (wanted && Date.now() - updated > often) void refetch({ cancelRefetch: false })
    }
    window.addEventListener('focus', look)
    return () => window.removeEventListener('focus', look)
  }, [wanted, updated, refetch])

  const old = weather.isError && Date.now() - updated > tooOld
  const now = wanted && !old ? weather.data : undefined
  const failed = wanted && weather.isError
  return useMemo(
    () => ({ services, client, shown, setShown, place, setPlace, locate, now, failed }),
    [services, client, shown, setShown, place, setPlace, locate, now, failed],
  )
}

const WeatherContext = createContext<ReturnType<typeof useWeatherController> | null>(null)

export function WeatherProvider({
  services,
  children,
}: {
  services: WeatherServices
  children: ReactNode
}) {
  return (
    <WeatherContext.Provider value={useWeatherController(services)}>
      {children}
    </WeatherContext.Provider>
  )
}

/** Null on systems without a notch to show it in. */
export const useWeather = () => useContext(WeatherContext)
