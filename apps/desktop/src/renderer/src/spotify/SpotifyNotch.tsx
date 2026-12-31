import { Button, ContextMenuTarget, IconButton, type ContextMenuEntry } from '@inlark/ui'
import {
  ArrowUpRight,
  Copy,
  MusicNote,
  Pause,
  Play,
  Shuffle,
  SkipBack,
  SkipForward,
  X,
} from '@inlark/ui/icons'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { copyContextText } from '../ContextMenus'
import type { SpotifyState, SpotifyTrack } from './contracts'
import { trackLink } from './model'
import { useSpotify, useSpotifyPlayer } from './runtime'
import './spotify.css'

/** Spotify in a notch at the top of the window. Nothing at all unless it is turned on. */
export function SpotifyNotch() {
  return useSpotify()?.shown ? <Notch /> : null
}

function Artwork({ track, className }: { track: SpotifyTrack | null; className: string }) {
  return track?.artwork ? (
    <img
      key={track.artwork}
      src={track.artwork}
      alt=""
      draggable={false}
      referrerPolicy="no-referrer"
      className={`shrink-0 object-contain ${className}`}
    />
  ) : (
    <span className={`grid shrink-0 place-items-center bg-white/10 text-white/60 ${className}`}>
      <MusicNote className="size-1/2" aria-hidden />
    </span>
  )
}

/** What the closed notch says when there is no song to name. */
function summary(player: SpotifyState | undefined, starting: boolean) {
  if (starting) return 'Opening Spotify…'
  if (player?.state === 'open') return player.track?.name ?? 'Nothing playing'
  if (player?.state === 'denied') return 'Needs permission'
  return 'Spotify'
}

function Notch() {
  const { setShown } = useSpotify()!
  const { player, control } = useSpotifyPlayer()
  const [open, setOpen] = useState(false)
  const notch = useRef<HTMLElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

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
  const now = player.data
  const track = now?.state === 'open' ? now.track : null
  const playing = now?.state === 'open' && now.playing
  const link = track && trackLink(track)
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
    { label: 'Hide player', icon: <X size={14} />, onSelect: () => setShown(false) },
  ]

  return (
    <ContextMenuTarget label="Spotify actions" items={items}>
      <section
        ref={notch}
        aria-label="Spotify"
        data-open={open || undefined}
        className="spotify-notch"
        onPointerEnter={() => soon(true)}
        onPointerLeave={() => soon(false)}
        onBlur={(event) => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
            clearTimeout(timer.current)
            setOpen(false)
          }
        }}
        // Before the buttons’ tooltips, which would otherwise keep Escape for themselves.
        onKeyDownCapture={(event) => {
          if (event.key !== 'Escape' || !open) return
          event.preventDefault()
          event.stopPropagation()
          clearTimeout(timer.current)
          setOpen(false)
          requestAnimationFrame(() => opener.current?.focus())
        }}
      >
        <button
          ref={opener}
          type="button"
          inert={open}
          aria-expanded={open}
          aria-label={`Spotify: ${summary(now, control.isPending && now?.state !== 'open')}`}
          className="spotify-notch-closed"
          onClick={() => {
            clearTimeout(timer.current)
            setOpen(true)
            requestAnimationFrame(() =>
              notch.current?.querySelector<HTMLElement>('[data-first]')?.focus(),
            )
          }}
        >
          <Artwork track={track} className="size-4.5 rounded-[3px]" />
          <span className="min-w-0 flex-1 truncate text-left">
            {summary(now, control.isPending && now?.state !== 'open')}
          </span>
          {track && (
            <span aria-hidden className="spotify-bars" data-playing={playing || undefined}>
              <i />
              <i />
              <i />
            </span>
          )}
        </button>
        <div inert={!open} className="spotify-notch-open">
          <Contents player={player} control={control} />
        </div>
      </section>
    </ContextMenuTarget>
  )
}

function Contents({ player, control }: ReturnType<typeof useSpotifyPlayer>) {
  const { services } = useSpotify()!
  const now = player.data
  if (now?.state !== 'open') {
    const [text, action] =
      now?.state === 'denied'
        ? [
            'macOS isn’t letting inlark control Spotify.',
            {
              label: 'Open System Settings',
              run: () => void services.permissions().catch(() => {}),
            },
          ]
        : now?.state === 'missing'
          ? ['Spotify isn’t installed on this Mac.', null]
          : player.isPending
            ? ['Connecting to Spotify…', null]
            : player.isError
              ? [
                  'Couldn’t reach Spotify.',
                  { label: 'Try again', run: () => void player.refetch() },
                ]
              : [
                  control.isError ? 'Spotify didn’t open. Try again.' : 'Spotify isn’t open.',
                  { label: 'Play Spotify', run: () => control.mutate('start') },
                ]
    return (
      <div className="grid h-full place-content-center justify-items-center gap-3 text-xs text-white/70">
        <p role="status">{control.isPending ? 'Opening Spotify…' : text}</p>
        {action && (
          <Button data-first onClick={action.run} disabled={control.isPending}>
            {action.label}
          </Button>
        )}
      </div>
    )
  }

  const { track, playing, position, shuffling } = now
  const byline = track && (track.artist || track.album)
  return (
    <div className="grid h-full content-between">
      <button
        type="button"
        title={track ? [track.name, byline, 'Open in Spotify'].join('\n') : 'Open Spotify'}
        onClick={() => control.mutate('show')}
        className="group flex w-full min-w-0 items-center gap-3 rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <Artwork track={track} className="size-13 rounded-[4px]" />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="truncate text-[13px] font-medium text-white">
            {track?.name ?? 'Nothing playing'}
          </span>
          {byline && <span className="truncate text-xs text-white/60">{byline}</span>}
        </span>
        <span className="flex items-center gap-0.5 self-start text-[10px] font-medium text-white/50 group-hover:text-white">
          Spotify <ArrowUpRight size={11} aria-hidden />
        </span>
      </button>
      <div aria-hidden className="h-[3px] overflow-hidden rounded-full bg-white/15">
        {track && track.duration > 0 && (
          <i
            // Starts over from what Spotify last said, so it never drifts far.
            key={`${track.id}:${player.dataUpdatedAt}`}
            className="spotify-progress"
            style={
              {
                '--spotify-at': Math.min(1, position / track.duration),
                animationDuration: `${track.duration}s`,
                animationDelay: `${-position}s`,
                animationPlayState: playing ? 'running' : 'paused',
              } as CSSProperties
            }
          />
        )}
      </div>
      <div className="spotify-controls">
        <IconButton
          label={shuffling ? 'Turn off shuffle' : 'Turn on shuffle'}
          aria-pressed={shuffling}
          onClick={() => control.mutate('shuffle')}
        >
          <Shuffle size={15} aria-hidden />
        </IconButton>
        <IconButton
          label="Previous song"
          disabled={!track}
          onClick={() => control.mutate('previous')}
        >
          <SkipBack size={18} aria-hidden />
        </IconButton>
        <IconButton
          data-first
          label={playing ? 'Pause' : 'Play'}
          onClick={() => control.mutate(playing ? 'pause' : 'play')}
        >
          {playing ? <Pause size={22} aria-hidden /> : <Play size={22} aria-hidden />}
        </IconButton>
        <IconButton label="Next song" disabled={!track} onClick={() => control.mutate('next')}>
          <SkipForward size={18} aria-hidden />
        </IconButton>
        {/* Keeps Play in the middle. */}
        <span />
      </div>
    </div>
  )
}
