import type { SpotifyServices } from './contracts'

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>

export function createSpotifyServices(invoke: Invoke): SpotifyServices {
  return {
    installed: () => invoke('spotify_installed'),
    player: () => invoke('spotify_player'),
    control: (action) => invoke('spotify_control', { action }),
    permissions: () => invoke('spotify_permissions'),
  }
}
