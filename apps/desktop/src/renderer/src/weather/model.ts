import type { WeatherPlace } from './contracts'

export type Sky = 'clear' | 'partly' | 'cloudy' | 'fog' | 'rain' | 'snow' | 'storm'

/** What a WMO weather code looks like. */
export function sky(code: number): Sky {
  if (code <= 1) return 'clear'
  if (code === 2) return 'partly'
  if (code === 3) return 'cloudy'
  if (code <= 48) return 'fog'
  if (code >= 95) return 'storm'
  return (code >= 71 && code <= 77) || code === 85 || code === 86 ? 'snow' : 'rain'
}

const names: Record<Sky, string> = {
  clear: 'Clear',
  partly: 'Partly cloudy',
  cloudy: 'Cloudy',
  fog: 'Fog',
  rain: 'Rain',
  snow: 'Snow',
  storm: 'Thunderstorm',
}
export const skyName = (code: number) => names[sky(code)]

/** The places that use Fahrenheit, going by the region in the system language. */
const fahrenheit = new Set(['US', 'BS', 'BZ', 'KY', 'LR', 'PW', 'FM', 'MH', 'PR', 'GU', 'VI'])

export function degrees(celsius: number, language: string) {
  let region: string | undefined
  try {
    region = new Intl.Locale(language).region
  } catch {
    /* Celsius, like most of the world. */
  }
  const shown = Math.round(region && fahrenheit.has(region) ? celsius * 1.8 + 32 : celsius)
  // Never “-0°”.
  return `${shown || 0}°`
}

/** The hour where the weather is, which may not be the hour here. */
export const hourLabel = (time: string, language: string) =>
  new Date(time).toLocaleTimeString(language, { hour: 'numeric' }).replace(/\s/g, '').toLowerCase()

export function isPlace(value: unknown): value is WeatherPlace | null {
  if (value === null) return true
  const place = value as Partial<WeatherPlace>
  return (
    typeof value === 'object' &&
    (place.kind === 'here' || place.kind === 'town') &&
    typeof place.name === 'string' &&
    Number.isFinite(place.latitude) &&
    Number.isFinite(place.longitude)
  )
}
