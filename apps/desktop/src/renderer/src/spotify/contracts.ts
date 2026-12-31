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

export interface SpotifyServices {
  installed(): Promise<SpotifyInstalled>
  player(): Promise<SpotifyState>
  control(action: SpotifyAction): Promise<SpotifyState>
  /** Opens the macOS setting that lets inlark control Spotify. */
  permissions(): Promise<void>
}
