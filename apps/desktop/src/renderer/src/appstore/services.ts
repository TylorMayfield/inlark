import { invoke, isTauri } from '@tauri-apps/api/core'

export type StoreApp = { id: string; name: string; bundleId: string }
export type StoreVersion = {
  id: string
  platform: string | null
  versionString: string | null
  appVersionState: string | null
  appStoreState: string | null
  createdDate: string | null
}
export type StoreReview = {
  id: string
  rating: number
  title: string | null
  body: string | null
  reviewerNickname: string | null
  createdDate: string | null
  territory: string | null
}
export type StoreBuild = {
  id: string
  version: string | null
  uploadedDate: string | null
  expirationDate: string | null
  expired: boolean | null
  processingState: string | null
}
export type StoreKey = { issuerId: string; keyId: string; privateKey: string }

export interface AppStoreServices {
  available: boolean
  connected(): Promise<boolean>
  connect(key: StoreKey): Promise<void>
  disconnect(): Promise<void>
  apps(cursor?: string): Promise<{ items: StoreApp[]; nextCursor: string | null }>
  versions(appId: string): Promise<StoreVersion[]>
  reviews(appId: string): Promise<StoreReview[]>
  builds(appId: string): Promise<StoreBuild[]>
  open(url: string): Promise<void>
}

export const appStoreServices: AppStoreServices = {
  available: isTauri(),
  connected: () => invoke('appstore_connected'),
  connect: (key) => invoke('appstore_connect', key),
  disconnect: () => invoke('appstore_disconnect'),
  apps: (cursor) => invoke('appstore_apps', { cursor }),
  versions: (appId) => invoke('appstore_versions', { appId }),
  reviews: (appId) => invoke('appstore_reviews', { appId }),
  builds: (appId) => invoke('appstore_builds', { appId }),
  open: (url) => invoke('open_mail_link', { url }),
}
