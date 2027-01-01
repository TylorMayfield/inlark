import type {
  SpotifyAction,
  SpotifyItem,
  SpotifyProblem,
  SpotifyState,
  SpotifyTrack,
} from './contracts'

/** How long until Spotify is worth asking again, in milliseconds. */
export function nextLook(player: SpotifyState | undefined) {
  if (!player || player.state === 'closed') return 10_000
  // Coming back to the window looks again, which is when either of these can have changed.
  if (player.state !== 'open') return false
  const left = player.track ? (player.track.duration - player.position) * 1000 : 0
  // The next song shows up as it starts, rather than up to five seconds into it.
  return player.playing && left > 0 ? Math.min(5_000, Math.max(1_000, left + 400)) : 5_000
}

/** What the player shows while Spotify is still answering. */
export function expected(player: SpotifyState | undefined, action: SpotifyAction | SpotifyItem) {
  if (player?.state !== 'open') return player
  if (typeof action === 'object') {
    // A playlist goes by its own name until Spotify says which song came first.
    const { uri, name, detail, artwork } = action
    const track = { id: uri, name, artist: detail, album: '', artwork, duration: 0 }
    return { ...player, playing: true, position: 0, track }
  }
  if (action === 'play') return { ...player, playing: true }
  if (action === 'pause') return { ...player, playing: false }
  if (action === 'shuffle') return { ...player, shuffling: !player.shuffling }
  return player
}

/** The web address of a song or episode, which opens for anyone it is sent to. */
export function trackLink(track: SpotifyTrack) {
  const [, kind, id] = /^spotify:(track|episode):([A-Za-z0-9]+)$/.exec(track.id) ?? []
  return kind ? `https://open.spotify.com/${kind}/${id}` : undefined
}

/** What an item says under its name, such as “Dec 30 · 31 min” for an episode. */
export function itemDetail(item: SpotifyItem, language: string) {
  // Old episodes can have only a year.
  const day = item.released?.length === 10 ? new Date(`${item.released}T12:00`) : null
  const date = day && {
    day: 'numeric' as const,
    month: 'short' as const,
    ...(day.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' as const }),
  }
  return [
    item.detail,
    date ? day.toLocaleDateString(language, date) : item.released,
    item.minutes && `${item.minutes} min`,
  ]
    .filter(Boolean)
    .join(' · ')
}

export const isPodcast = (item: SpotifyItem) => item.uri.startsWith('spotify:show:')

export function spotifyProblem(cause: unknown): SpotifyProblem {
  const problem = cause as Partial<SpotifyProblem> | null
  return typeof problem?.message === 'string' && problem.kind
    ? { kind: problem.kind, message: problem.message }
    : { kind: 'other', message: 'Something went wrong with Spotify. Try again.' }
}
