import type { SpotifyServices } from './contracts'

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>

export function createSpotifyServices(invoke: Invoke): SpotifyServices {
  return {
    installed: () => invoke('spotify_installed'),
    player: () => invoke('spotify_player'),
    control: (action) => invoke('spotify_control', { action }),
    permissions: () => invoke('spotify_permissions'),
    play: ({ uri, context }) => invoke('spotify_play', { uri, context }),
    account: () => invoke('spotify_account'),
    connect: (clientId) => invoke('spotify_connect', { clientId }),
    cancelConnect: () => invoke('spotify_connect_cancel'),
    disconnect: () => invoke('spotify_disconnect'),
    list: (list) => invoke('spotify_list', { list }),
    search: (text) => invoke('spotify_search', { text }),
    episodes: (show) => invoke('spotify_episodes', { show }),
    open: (url) => invoke('open_mail_link', { url }),
  }
}
