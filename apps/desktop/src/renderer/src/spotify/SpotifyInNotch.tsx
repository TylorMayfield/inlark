import { Button, IconButton } from '@inlark/ui'
import {
  ArrowUpRight,
  MusicNote,
  Pause,
  Play,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
} from '@inlark/ui/icons'
import type { CSSProperties } from 'react'
import type { SpotifyState, SpotifyTrack } from './contracts'
import { useSpotify, type useSpotifyPlayer } from './runtime'

export function Artwork({
  track,
  className,
}: {
  track: Pick<SpotifyTrack, 'artwork'> | null
  className: string
}) {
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
export function spotifySummary(player: SpotifyState | undefined, starting: boolean) {
  if (starting) return 'Opening Spotify…'
  if (player?.state === 'open') return player.track?.name ?? 'Nothing playing'
  if (player?.state === 'denied') return 'Needs permission'
  return 'Spotify'
}

export function SpotifyGlance({
  player,
  starting,
}: {
  player: SpotifyState | undefined
  starting: boolean
}) {
  const track = player?.state === 'open' ? player.track : null
  const playing = player?.state === 'open' && player.playing
  return (
    <>
      <Artwork track={track} className="size-4.5 rounded-[3px]" />
      <span className="min-w-0 flex-1 truncate text-left">{spotifySummary(player, starting)}</span>
      {track && (
        <span aria-hidden className="spotify-bars" data-playing={playing || undefined}>
          <i />
          <i />
          <i />
        </span>
      )}
    </>
  )
}

export function SpotifyPanel({
  player,
  control,
  find,
}: ReturnType<typeof useSpotifyPlayer> & {
  /** Opens the list of things to play. */
  find: () => void
}) {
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
          <span className="flex gap-2">
            <Button data-first onClick={action.run} disabled={control.isPending}>
              {action.label}
            </Button>
            {now?.state === 'closed' && (
              <Button data-find onClick={find} disabled={control.isPending}>
                Pick something
              </Button>
            )}
          </span>
        )}
      </div>
    )
  }

  const { track, playing, position, shuffling } = now
  const failed = control.isError && typeof control.variables === 'object' && control.variables
  const byline = failed ? `Couldn’t play ${failed.name}` : track && (track.artist || track.album)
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
        <IconButton data-find label="Pick something to play" onClick={find}>
          <Search size={15} aria-hidden />
        </IconButton>
      </div>
    </div>
  )
}
