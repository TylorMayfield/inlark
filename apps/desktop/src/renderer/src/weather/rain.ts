import { useEffect } from 'react'
import { useNotch } from '../notch/runtime'
import { lastTold, tell } from '../notch/told'
import type { Weather, WeatherQuarter } from './contracts'
import { sky } from './model'
import { useWeather } from './runtime'

const minute = 60_000
const falling = (code: number) => ['rain', 'snow', 'storm'].includes(sky(code))
/** Enough to get wet in, and more likely than not. */
const wet = ({ amount, chance }: WeatherQuarter) => amount >= 0.1 && (chance ?? 100) >= 50

export type Rain = { name: 'Rain' | 'Snow' | 'Thunderstorm'; starts: number }

/** What is likely to start falling within the hour, when nothing is now. */
export function rainSoon(
  { now: current, quarters }: Pick<Weather, 'now' | 'quarters'>,
  now: number,
): Rain | undefined {
  if (falling(current.code)) return undefined
  const first = quarters.find((quarter) => quarter.starts + 15 * minute > now && wet(quarter))
  if (!first || first.starts < now - 5 * minute || first.starts > now + 60 * minute)
    return undefined
  const kind = sky(first.code)
  return {
    name: kind === 'snow' ? 'Snow' : kind === 'storm' ? 'Thunderstorm' : 'Rain',
    starts: first.starts,
  }
}

/** Forecasts shift as they are renewed, and showers come and go, without being news again. */
export const sameRain = (a: number, b: number) => Math.abs(a - b) < 3 * 60 * minute

/** Says in the notch, once, that rain is likely within the hour. */
export function useRainAlert() {
  const notch = useNotch()
  const weather = useWeather()
  const now = weather?.now
  const place = weather?.place
  const where = place?.kind === 'town' ? `In ${place.name}` : 'Near you'
  useEffect(() => {
    if (!notch) return
    const look = () => {
      const rain = now && rainSoon(now, Date.now())
      if (!rain) return notch.withdraw(['rain'])
      const told = lastTold('rain')
      if (told !== undefined && sameRain(told, rain.starts)) return
      tell('rain', rain.starts)
      const at = new Date(rain.starts).toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
      })
      notch.announce({
        id: 'rain',
        kind: 'rain',
        title: `${rain.name} likely around ${at}`,
        detail: where,
        until: rain.starts + 10 * minute,
      })
    }
    look()
    const timer = setInterval(look, minute)
    return () => clearInterval(timer)
  }, [notch, now, where])
}
