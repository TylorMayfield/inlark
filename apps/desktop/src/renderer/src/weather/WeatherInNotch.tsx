import {
  Cloud,
  CloudFog,
  CloudRain,
  CloudSnow,
  CloudStorm,
  CloudSun,
  Location,
  Moon,
  Sun,
} from '@inlark/ui/icons'
import type { WeatherHour } from './contracts'
import { degrees, hourLabel, sky, skyName } from './model'
import { useWeather } from './runtime'

function SkyIcon({ hour, size }: { hour: WeatherHour; size: number }) {
  const kind = sky(hour.code)
  const Icon =
    kind === 'clear'
      ? hour.day
        ? Sun
        : Moon
      : {
          // A sun at night would be wrong.
          partly: hour.day ? CloudSun : Cloud,
          cloudy: Cloud,
          fog: CloudFog,
          rain: CloudRain,
          snow: CloudSnow,
          storm: CloudStorm,
        }[kind]
  return <Icon size={size} className="shrink-0" aria-hidden />
}

export function WeatherGlance() {
  const now = useWeather()?.now?.now
  if (!now) return null
  const temperature = degrees(now.temperature, navigator.language)
  return (
    <span className="flex shrink-0 items-center gap-1 tabular-nums">
      <SkyIcon hour={now} size={14} />
      <span aria-hidden>{temperature}</span>
      <span className="sr-only">
        {skyName(now.code)}, {temperature}
      </span>
    </span>
  )
}

export function WeatherPanel() {
  const { now: weather, place, locate } = useWeather()!
  const language = navigator.language
  if (!place)
    return (
      <div className="flex h-full items-center justify-between gap-3 text-xs text-white/65">
        <span role="status" className="min-w-0">
          {locate.isPending
            ? 'Finding your location…'
            : locate.data?.state === 'denied'
              ? 'macOS isn’t sharing your location. Choose a town in Settings, under Integrations.'
              : locate.isError
                ? 'Couldn’t find your location. Try again, or choose a town in Settings.'
                : 'See the weather here'}
        </span>
        {locate.data?.state !== 'denied' && (
          <button
            type="button"
            className="notch-action"
            disabled={locate.isPending}
            onClick={() => locate.mutate()}
          >
            <Location size={13} aria-hidden /> Use my location
          </button>
        )}
      </div>
    )
  if (!weather)
    return (
      <p role="status" className="grid h-full place-content-center text-xs text-white/65">
        {/* It is asked for again by itself. */}
        The weather isn’t available right now.
      </p>
    )
  return (
    <div className="flex h-full items-center justify-between">
      <span
        className="flex items-center gap-2.5"
        title={`${place.name}: ${skyName(weather.now.code)}\nWeather data by Open-Meteo.com`}
      >
        <SkyIcon hour={weather.now} size={26} />
        <span className="grid">
          <span className="text-[19px] leading-6 font-semibold tabular-nums">
            {degrees(weather.now.temperature, language)}
          </span>
          <span className="text-[10px] leading-3.5 text-white/65 tabular-nums">
            <span className="sr-only">{skyName(weather.now.code)}. </span>High{' '}
            {degrees(weather.high, language)}, low {degrees(weather.low, language)}
          </span>
        </span>
      </span>
      <ul className="flex gap-3 text-[10px] leading-3.5">
        {weather.hours.slice(0, 5).map((hour) => (
          <li key={hour.time} className="grid justify-items-center gap-1">
            <span className="text-white/65">{hourLabel(hour.time, language)}</span>
            <SkyIcon hour={hour} size={15} />
            <span className="sr-only">{skyName(hour.code)}</span>
            <span className="tabular-nums">{degrees(hour.temperature, language)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
