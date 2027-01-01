import type { RaindropServices } from './contracts'

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>

export function createRaindropServices(invoke: Invoke): RaindropServices {
  return {
    status: () => invoke('raindrop_status'),
    connect: (token) => invoke('raindrop_connect', { token }),
    disconnect: () => invoke('raindrop_disconnect'),
    shelf: () => invoke('raindrop_shelf'),
    list: (query) => invoke('raindrop_list', { query }),
    add: (link, { collection, tags = [] }) => invoke('raindrop_add', { link, collection, tags }),
    change: (id, change) => invoke('raindrop_change', { id, change }),
    trash: (id) => invoke('raindrop_trash', { id }),
    remove: (id) => invoke('raindrop_remove', { id }),
    createCollection: (title) => invoke('raindrop_create_collection', { title }),
    open: (url) => invoke('open_mail_link', { url }),
  }
}
