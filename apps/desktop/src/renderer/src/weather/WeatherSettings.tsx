import { useQuery } from '@tanstack/react-query'
import { Button, Notice, Switch } from '@inlark/ui'
import { CloudSun, Location } from '@inlark/ui/icons'
import { useEffect, useId, useState } from 'react'
import { useWeather } from './runtime'

/** The weather in Settings → Integrations, on systems with a notch to show it in. */
export function WeatherSettings() {
  return useWeather() ? <Section /> : null
}

function Section() {
  const id = useId()
  const { services, client, shown, setShown, place, setPlace, locate, failed } = useWeather()!
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setName(text.trim()), 350)
    return () => clearTimeout(timer)
  }, [text])
  const towns = useQuery(
    {
      queryKey: ['towns', name],
      queryFn: () => services.towns(name),
      enabled: name.length > 1,
      staleTime: Infinity,
    },
    client,
  )
  const searching = text.trim().length > 1
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="overflow-hidden rounded-lg border border-border-strong bg-surface/40"
    >
      <header className="flex items-start gap-3 px-5 py-5">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-border-strong bg-raised text-secondary">
          <CloudSun size={18} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h3 id={`${id}-title`} className="text-[13px] font-semibold text-strong">
            Weather
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Shown in the notch at the top of the window. The forecast comes from Open-Meteo.com,
            which gets only the place, to within about 10 km.
          </p>
        </div>
        <Switch aria-label="Show the weather" checked={shown} onCheckedChange={setShown} />
      </header>
      {shown && (
        <div className="grid gap-3 border-t border-border px-5 py-4">
          <p className="text-xs text-secondary">
            {place ? `Showing ${place.name}.` : 'Choose where to show the weather for.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={locate.isPending} onClick={() => locate.mutate()}>
              <Location size={14} aria-hidden />
              {locate.isPending ? 'Finding your location…' : 'Use my location'}
            </Button>
            <input
              type="search"
              aria-label="Search for a town"
              placeholder="Or search for a town"
              value={text}
              maxLength={80}
              onChange={(event) => setText(event.target.value)}
              className="h-8 min-w-0 flex-1 rounded-md border border-border-strong bg-surface px-2.5 text-xs text-foreground"
            />
          </div>
          {locate.data?.state === 'denied' && (
            <Notice
              action={{
                label: 'Open System Settings',
                run: () => void services.permissions().catch(() => {}),
              }}
            >
              macOS isn’t sharing your location with inlark. Turn it on in System Settings, or
              search for your town.
            </Notice>
          )}
          {locate.isError && (
            <Notice>Couldn’t find your location. Try again, or search for your town.</Notice>
          )}
          {failed && <Notice>Couldn’t reach the weather service. inlark will try again.</Notice>}
          {searching && towns.isError && <Notice>Couldn’t search for towns. Try again.</Notice>}
          {searching && towns.data?.length === 0 && (
            <p role="status" className="text-xs text-muted">
              No towns found.
            </p>
          )}
          {searching && !!towns.data?.length && (
            <ul aria-label="Towns" className="grid gap-0.5">
              {towns.data.map((town) => (
                <li key={`${town.latitude},${town.longitude},${town.name},${town.area}`}>
                  <button
                    type="button"
                    className="flex w-full gap-2 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-hover"
                    onClick={() => {
                      setPlace({
                        kind: 'town',
                        name: town.name,
                        latitude: town.latitude,
                        longitude: town.longitude,
                      })
                      setText('')
                    }}
                  >
                    <span className="text-strong">{town.name}</span>
                    <span className="truncate text-muted">{town.area}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
