import { ContextMenuTarget, IconButton, type ContextMenuEntry } from '@inlark/ui'
import { Copy, MusicNote, Pause, Play, Shuffle, SkipBack, SkipForward, X } from '@inlark/ui/icons'
import type { CSSProperties } from 'react'
import { copyContextText } from '../ContextMenus'
import { SidebarItem } from '../native-mail/navigation/WorkspaceSidebar'
import type { SpotifyTrack } from './contracts'
import { trackLink } from './model'
import { useSpotify, useSpotifyPlayer } from './runtime'
import './spotify.css'

/** What Spotify is playing, above the sidebar's footer. Nothing at all unless it is turned on. */
export function SpotifyPlayer() {
  return useSpotify()?.shown ? <Player /> : null
}

function Artwork({ track }: { track: SpotifyTrack | null }) {
  return track?.artwork ? (
    <img
      src={track.artwork}
      alt=""
      draggable={false}
      referrerPolicy="no-referrer"
      className="size-9 shrink-0 rounded-[4px] bg-raised object-contain"
    />
  ) : (
    <span className="grid size-9 shrink-0 place-items-center rounded-[4px] bg-raised text-muted">
      <MusicNote size={16} aria-hidden />
    </span>
  )
}

function Player() {
  const { services, setShown } = useSpotify()!
  const { player, control } = useSpotifyPlayer()
  const hide: ContextMenuEntry = {
    label: 'Hide player',
    icon: <X size={14} />,
    onSelect: () => setShown(false),
  }
  const now = player.data

  if (now?.state !== 'open') {
    const denied = now?.state === 'denied'
    const starting = control.isPending
    return (
      <ContextMenuTarget label="Spotify actions" items={[hide]}>
        <section aria-label="Spotify" className="border-t border-border-strong/60 py-2">
          {denied ? (
            <div className="grid gap-1 px-2 py-1 text-xs text-muted">
              <p>inlark needs permission to control Spotify.</p>
              <button
                type="button"
                className="justify-self-start rounded text-strong underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-accent"
                onClick={() => void services.permissions().catch(() => {})}
              >
                Open System Settings
              </button>
            </div>
          ) : now?.state === 'missing' ? (
            <p className="px-2 py-1 text-xs text-muted">Spotify isn’t installed.</p>
          ) : player.isPending ? (
            <p role="status" className="px-2 py-2 text-xs text-muted">
              Connecting to Spotify…
            </p>
          ) : (
            <SidebarItem disabled={starting} onClick={() => control.mutate('start')}>
              <Play size={16} aria-hidden />
              <span role="status">{starting ? 'Opening Spotify…' : 'Play Spotify'}</span>
            </SidebarItem>
          )}
        </section>
      </ContextMenuTarget>
    )
  }

  const { track, playing, position, shuffling } = now
  const link = track && trackLink(track)
  const byline = track && (track.artist || track.album)
  return (
    <ContextMenuTarget
      label="Spotify actions"
      items={[
        {
          label: shuffling ? 'Turn off shuffle' : 'Turn on shuffle',
          icon: <Shuffle size={14} />,
          onSelect: () => control.mutate('shuffle'),
        },
        ...(link
          ? [
              {
                label: 'Copy link',
                icon: <Copy size={14} />,
                onSelect: () => copyContextText(link),
              },
            ]
          : []),
        { separator: true },
        hide,
      ]}
    >
      <section aria-label="Spotify" className="relative border-t border-border-strong/60 pt-2 pb-1">
        {track && track.duration > 0 && (
          <i
            // Starts over from what Spotify last said, so it never drifts far.
            key={`${track.id}:${player.dataUpdatedAt}`}
            aria-hidden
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
        <button
          type="button"
          title={track ? [track.name, byline, 'Open in Spotify'].join('\n') : 'Open Spotify'}
          onClick={() => control.mutate('show')}
          className="flex w-full min-w-0 items-center gap-2.5 rounded-md p-1.5 text-left hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent"
        >
          <Artwork key={track?.artwork} track={track} />
          <span className="grid min-w-0 gap-0.5">
            <span className="truncate text-xs font-medium text-strong">
              {track?.name ?? 'Nothing playing'}
            </span>
            {byline && <span className="truncate text-[11px] text-muted">{byline}</span>}
          </span>
        </button>
        <div className="flex items-center justify-between pr-0.5 pl-1.5">
          <span className="text-[10px] font-medium text-faint">Spotify</span>
          <div className="flex items-center">
            <IconButton
              label="Previous song"
              disabled={!track}
              onClick={() => control.mutate('previous')}
            >
              <SkipBack size={15} aria-hidden />
            </IconButton>
            <IconButton
              label={playing ? 'Pause' : 'Play'}
              onClick={() => control.mutate(playing ? 'pause' : 'play')}
            >
              {playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
            </IconButton>
            <IconButton label="Next song" disabled={!track} onClick={() => control.mutate('next')}>
              <SkipForward size={15} aria-hidden />
            </IconButton>
          </div>
        </div>
      </section>
    </ContextMenuTarget>
  )
}
