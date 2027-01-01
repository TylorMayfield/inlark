import { ContextMenuTarget, IconButton, type ContextMenuEntry } from '@inlark/ui'
import { CloudRain, Copy, Key, Mail, Package, Receipt, Reply, Video, X } from '@inlark/ui/icons'
import { useEffect, useRef, useState } from 'react'
import { copyContextText } from '../ContextMenus'
import { trackLink } from '../spotify/model'
import { useSpotify, useSpotifyPlayer } from '../spotify/runtime'
import { SpotifyPicker, type PickerView } from '../spotify/SpotifyPicker'
import { SpotifyGlance, SpotifyPanel, spotifySummary } from '../spotify/SpotifyInNotch'
import { useRainAlert } from '../weather/rain'
import { useWeather } from '../weather/runtime'
import { WeatherGlance, WeatherPanel } from '../weather/WeatherInNotch'
import { startsIn, type NotchAlert } from './model'
import { useNotch, useNotchState } from './runtime'
import './notch.css'

const icons = {
  code: Key,
  reply: Reply,
  payment: Receipt,
  mail: Mail,
  call: Video,
  parcel: Package,
  rain: CloudRain,
}

/** The notch at the top of the window. Nothing at all while it has nothing to show. */
export function Notch() {
  const spotify = useSpotify()?.shown ?? false
  const weather = useWeather()
  const { alerts } = useNotchState()
  useRainAlert()
  // On its own, weather waits until there is some. Beside a song it can offer to be set up.
  const ready = !!weather?.shown && (!!weather.place || spotify)
  return spotify || (ready && weather?.now) || alerts.length ? (
    <Contents spotify={spotify} weather={ready} />
  ) : null
}

function Contents({ spotify, weather }: { spotify: boolean; weather: boolean }) {
  const { alerts, unfolded, hold, fold } = useNotchState()
  const { player, control } = useSpotifyPlayer()
  const setSpotify = useSpotify()!.setShown
  const setWeather = useWeather()!.setShown
  const [open, setOpen] = useState(false)
  /** What there is to play takes the place of everything else until something is picked. */
  const [picker, setPicker] = useState<PickerView | null>(null)
  const notch = useRef<HTMLElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => () => hold(false), [hold])

  /** An alert that opened by itself stays as it is, so its button never moves from under a click. */
  const alerting = !open && !!unfolded
  const picking = open && spotify ? picker : null
  useEffect(() => {
    if (!open) setPicker(null)
  }, [open])
  /** Goes back to the controls, with the keyboard on the one named. */
  const leavePicker = (to: 'find' | 'first') => {
    setPicker(null)
    requestAnimationFrame(() =>
      notch.current?.querySelector<HTMLElement>(`.notch-open [data-${to}]`)?.focus(),
    )
  }
  const close = () => {
    clearTimeout(timer.current)
    hold(false)
    fold()
    setOpen(false)
  }
  /** Waits a moment, so passing over the notch on the way elsewhere changes nothing. */
  const soon = (next: boolean) => {
    clearTimeout(timer.current)
    timer.current = setTimeout(
      () => {
        // Someone using the keyboard keeps it open wherever the pointer is.
        if (next || !notch.current?.querySelector(':focus-visible')) setOpen(next)
      },
      next ? 90 : 220,
    )
  }

  // Its text field keeps the keyboard, so leaving with the pointer alone doesn't close it.
  useEffect(() => {
    if (!picking) return
    const outside = (event: PointerEvent) => {
      if (!notch.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [picking])

  const now = player.data
  const track = spotify && now?.state === 'open' ? now.track : null
  const link = track && trackLink(track)
  const starting = control.isPending && now?.state !== 'open'
  const items: ContextMenuEntry[] = [
    ...(link
      ? [
          {
            label: 'Copy link',
            icon: <Copy size={14} />,
            onSelect: () => copyContextText(link),
          },
        ]
      : []),
    ...(spotify
      ? [{ label: 'Hide player', icon: <X size={14} />, onSelect: () => setSpotify(false) }]
      : []),
    ...(weather
      ? [{ label: 'Hide weather', icon: <X size={14} />, onSelect: () => setWeather(false) }]
      : []),
  ]

  const waiting = alerts[0]
  const WaitingIcon = waiting && icons[waiting.kind]
  const rows = alerting ? [unfolded!] : alerts
  const label = waiting ? waiting.title : spotify ? spotifySummary(now, starting) : 'Weather'
  const narrow = !waiting && !spotify
  const height = alerting
    ? 84
    : picking
      ? 400
      : 24 +
        rows.length * 48 +
        (spotify ? 134 : 0) +
        (weather ? (spotify || rows.length ? 75 : 62) : 0)

  const body = (
    <section
      ref={notch}
      aria-label="Notch"
      data-open={open || alerting || undefined}
      className="notch"
      style={{
        width: open || alerting ? 340 : narrow ? 92 : 248,
        height: open || alerting ? height : 28,
      }}
      onPointerEnter={() => (alerting ? hold(true) : soon(true))}
      onPointerLeave={() => {
        hold(false)
        if (!alerting) soon(false)
      }}
      onFocus={() => alerting && hold(true)}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return
        hold(false)
        if (event.relatedTarget) {
          clearTimeout(timer.current)
          setOpen(false)
        }
      }}
      // Before the buttons’ tooltips, which would otherwise keep Escape for themselves.
      onKeyDownCapture={(event) => {
        if (event.key !== 'Escape' || !(open || alerting)) return
        event.preventDefault()
        event.stopPropagation()
        if (picking === 'library') return leavePicker('find')
        if (picking) return setPicker('library')
        close()
        requestAnimationFrame(() => opener.current?.focus())
      }}
    >
      <button
        ref={opener}
        type="button"
        inert={open || alerting}
        aria-expanded={open}
        className="notch-closed"
        onClick={() => {
          clearTimeout(timer.current)
          setOpen(true)
          requestAnimationFrame(() =>
            (
              notch.current?.querySelector<HTMLElement>('[data-first]') ??
              notch.current?.querySelector<HTMLElement>('.notch-open button')
            )?.focus(),
          )
        }}
      >
        {waiting && !alerting ? (
          <>
            <WaitingIcon size={14} className="notch-waiting" aria-hidden />
            <span className="min-w-0 flex-1 truncate text-left">{label}</span>
          </>
        ) : spotify ? (
          <SpotifyGlance player={now} starting={starting} />
        ) : (
          <span className={narrow ? 'sr-only' : 'flex-1'}>{narrow && label}</span>
        )}
        {weather && <WeatherGlance />}
      </button>
      <div inert={!open && !alerting} className="notch-open" data-alerting={alerting || undefined}>
        {picking && (
          <SpotifyPicker
            view={picking}
            show={setPicker}
            leave={() => leavePicker('find')}
            play={(item) => {
              control.mutate(item)
              leavePicker('first')
            }}
          />
        )}
        {!picking && rows.map((alert) => <AlertRow key={alert.id} alert={alert} close={close} />)}
        {!alerting && !picking && spotify && (
          <div className="h-[134px] pt-1.5">
            <SpotifyPanel player={player} control={control} find={() => setPicker('library')} />
          </div>
        )}
        {!alerting && !picking && weather && (
          <div
            className={
              spotify || rows.length ? 'mt-3 h-[63px] border-t border-white/12 pt-2' : 'h-[62px]'
            }
          >
            <WeatherPanel />
          </div>
        )}
      </div>
      <span role="status" className="sr-only">
        {unfolded && `${unfolded.title}. ${unfolded.detail}`}
      </span>
    </section>
  )
  return items.length ? (
    <ContextMenuTarget label="Notch actions" items={items}>
      {body}
    </ContextMenuTarget>
  ) : (
    body
  )
}

function AlertRow({ alert, close }: { alert: NotchAlert; close: () => void }) {
  const { withdraw } = useNotch()!
  const [done, setDone] = useState(false)
  const [failed, setFailed] = useState(false)
  const [now, setNow] = useState(Date.now)
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(leaving.current), [])
  const counting = alert.starts !== undefined
  useEffect(() => {
    if (!counting) return
    const timer = setInterval(() => setNow(Date.now()), 10_000)
    return () => clearInterval(timer)
  }, [counting])
  const Icon = icons[alert.kind]
  const leave = () => {
    withdraw([alert.id])
    close()
  }
  async function run() {
    setFailed(false)
    try {
      await alert.run?.()
    } catch {
      setFailed(true)
      return
    }
    if (!alert.done) return leave()
    setDone(true)
    leaving.current = setTimeout(leave, 1_100)
  }
  return (
    <div className="flex h-12 items-center gap-2.5">
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white/12">
        <Icon size={16} aria-hidden />
      </span>
      <span className="grid min-w-0 flex-1">
        <span className="truncate text-[13px] leading-4.5 font-semibold tabular-nums">
          {alert.title}
        </span>
        <span className="truncate text-[11px] leading-4 text-white/65">
          {failed
            ? 'That didn’t work. Try again.'
            : alert.starts === undefined
              ? alert.detail
              : startsIn(alert.starts, now)}
        </span>
      </span>
      {alert.action && (
        <button
          type="button"
          data-first
          className="notch-action"
          disabled={done}
          onClick={() => void run()}
        >
          {done ? alert.done : alert.action}
        </button>
      )}
      <IconButton label="Dismiss" className="notch-dismiss" onClick={leave}>
        <X size={13} aria-hidden />
      </IconButton>
    </div>
  )
}
