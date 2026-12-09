import type { StoreApp, StoreVersion } from './services'

export type StoreTab = 'releases' | 'reviews' | 'testflight'
export const storeTabs: { id: StoreTab; label: string }[] = [
  { id: 'releases', label: 'Releases' },
  { id: 'reviews', label: 'Reviews' },
  { id: 'testflight', label: 'TestFlight' },
]
export const storeTab = (value: unknown): StoreTab =>
  storeTabs.find((tab) => tab.id === value)?.id ?? 'releases'

export const storeError = (error: unknown) =>
  typeof error === 'string'
    ? error
    : error instanceof Error
      ? error.message
      : 'Could not load App Store Connect. Try again.'

/** Apple's enum names, in sentence case. */
export function stateLabel(state: string | null) {
  if (!state) return 'Unknown'
  const words = state.toLowerCase().replaceAll('_', ' ')
  return words[0]!.toUpperCase() + words.slice(1)
}

export const storeDate = (value: string | null) => {
  const date = value ? new Date(value) : null
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
    : '—'
}

export const platformLabel = (platform: string | null) =>
  ({ IOS: 'iOS', MAC_OS: 'macOS', TV_OS: 'tvOS', VISION_OS: 'visionOS' })[platform ?? ''] ??
  platform ??
  '—'

export const versionState = (version: StoreVersion) =>
  version.appVersionState ?? version.appStoreState

export const needsAttention = (state: string | null) =>
  /REJECTED|INVALID_BINARY|PENDING_DEVELOPER_RELEASE|WAITING_FOR_EXPORT/.test(state ?? '') &&
  state !== 'DEVELOPER_REJECTED'

const isLive = (state: string | null) =>
  state === 'READY_FOR_DISTRIBUTION' || state === 'READY_FOR_SALE'

const newest = (a: { createdDate: string | null }, b: { createdDate: string | null }) =>
  Date.parse(b.createdDate ?? '') - Date.parse(a.createdDate ?? '') || 0

/** For each platform: the newest version, plus the one on sale when that is a different one. */
export function currentVersions(versions: StoreVersion[]) {
  const platforms = new Map<string, StoreVersion[]>()
  for (const version of [...versions].sort(newest)) {
    const platform = version.platform ?? ''
    platforms.set(platform, [...(platforms.get(platform) ?? []), version])
  }
  return [...platforms.values()].flatMap((list) => {
    const live = list.find((version) => isLive(versionState(version)))
    return live && live !== list[0] ? [list[0]!, live] : [list[0]!]
  })
}

export type AppResult<T> = { app: StoreApp; items?: T[]; error?: string }

/** At most three requests at once. One app failing never hides the others. */
export async function loadForApps<T>(
  apps: StoreApp[],
  load: (appId: string) => Promise<T[]>,
  cancelled: () => boolean = () => false,
): Promise<AppResult<T>[]> {
  const results: AppResult<T>[] = apps.map((app) => ({ app }))
  let next = 0
  const worker = async () => {
    while (next < results.length && !cancelled()) {
      const result = results[next++]!
      try {
        result.items = await load(result.app.id)
      } catch (error) {
        result.error = storeError(error)
      }
    }
  }
  await Promise.all([worker(), worker(), worker()])
  return results
}

export async function allApps(
  load: (cursor?: string) => Promise<{ items: StoreApp[]; nextCursor: string | null }>,
) {
  const apps: StoreApp[] = []
  let cursor: string | undefined
  for (let page = 0; page < 5; page++) {
    const result = await load(cursor)
    apps.push(...result.items)
    if (!result.nextCursor) break
    cursor = result.nextCursor
  }
  return apps.sort((a, b) => a.name.localeCompare(b.name))
}

export const appStoreLink = (appId?: string) =>
  appId
    ? `https://appstoreconnect.apple.com/apps/${encodeURIComponent(appId)}/distribution`
    : 'https://appstoreconnect.apple.com/apps'
