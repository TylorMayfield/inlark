export interface StorageVolume {
  name: string
  path: string
  totalBytes: number
  availableBytes: number
}

export interface StorageLocations {
  homePath: string
  platform: string
  volumes: StorageVolume[]
}

export interface StorageEntry {
  id: number
  name: string
  path: string
  kind: 'folder' | 'file' | 'skipped'
  bytes: number
  files: number
  skipped: number
  canTrash: boolean
}

export interface StorageProgress {
  id: number
  rootPath: string
  status: 'scanning' | 'complete' | 'cancelled' | 'failed'
  bytes: number
  files: number
  skipped: number
  currentPath: string
  limited: boolean
  error: string | null
}

export interface StorageFolder {
  entry: StorageEntry
  breadcrumbs: StorageEntry[]
  children: StorageEntry[]
  totalChildren: number
  offset: number
  segments: { entry: StorageEntry; children: StorageEntry[] }[]
}

export interface StorageServices {
  available: boolean
  locations(): Promise<StorageLocations>
  start(path: string): Promise<StorageProgress>
  status(scanId: number): Promise<StorageProgress>
  cancel(scanId: number): Promise<void>
  folder(scanId: number, entryId: number, offset: number): Promise<StorageFolder>
  reveal(scanId: number, entryId: number): Promise<void>
  trash(scanId: number, entryId: number): Promise<void>
}
