export type SpotifyInstalled = 'unsupported' | 'missing' | 'ready'

export type SpotifyAction = 'start' | 'play' | 'pause' | 'next' | 'previous' | 'shuffle' | 'show'

export interface SpotifyTrack {
  id: string
  name: string
  artist: string
  album: string
  artwork: string | null
  /** Seconds. */
  duration: number
}

export type SpotifyState =
  | { state: 'missing' | 'closed' | 'denied' }
  | {
      state: 'open'
      playing: boolean
      shuffling: boolean
      /** Seconds. */
      position: number
      track: SpotifyTrack | null
    }

/** Something that can be played. */
export interface SpotifyItem {
  uri: string
  name: string
  /** The artist, the person who made the playlist, or the publisher. */
  detail: string
  artwork: string | null
  /** What keeps playing afterwards. */
  context: string | null
  /** The day an episode came out. */
  released: string | null
  /** How long an episode lasts. */
  minutes: number | null
}

export interface SpotifySection {
  kind: 'songs' | 'podcasts' | 'episodes' | 'artists' | 'albums' | 'playlists'
  items: SpotifyItem[]
}

export type SpotifyList = 'recent' | 'playlists' | 'podcasts'

export type SpotifyAccount = 'none' | 'expired' | 'connected'

export interface SpotifyProblem {
  kind: 'signIn' | 'cancelled' | 'other'
  message: string
}

export interface SpotifyServices {
  installed(): Promise<SpotifyInstalled>
  player(): Promise<SpotifyState>
  control(action: SpotifyAction): Promise<SpotifyState>
  /** Opens the macOS setting that lets inlark control Spotify. */
  permissions(): Promise<void>
  play(item: SpotifyItem): Promise<SpotifyState>
  account(): Promise<SpotifyAccount>
  /** Signs in in the browser. Without a client ID, with the one already saved. */
  connect(clientId?: string): Promise<SpotifyAccount>
  cancelConnect(): Promise<void>
  disconnect(): Promise<void>
  list(list: SpotifyList): Promise<SpotifyItem[]>
  search(text: string): Promise<SpotifySection[]>
  /** The newest episodes of a podcast. */
  episodes(show: string): Promise<SpotifyItem[]>
  /** Opens a page in the browser. */
  open(url: string): Promise<void>
}
