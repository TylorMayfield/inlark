import type { StorageServices } from './contracts'

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>

export function createStorageServices(invoke: Invoke, available: boolean): StorageServices {
  return {
    available,
    locations: () => invoke('storage_locations'),
    start: (path) => invoke('storage_scan_start', { path }),
    status: (scanId) => invoke('storage_scan_status', { scanId }),
    cancel: (scanId) => invoke('storage_scan_cancel', { scanId }),
    folder: (scanId, entryId, offset) => invoke('storage_folder', { scanId, entryId, offset }),
    reveal: (scanId, entryId) => invoke('storage_reveal', { scanId, entryId }),
    trash: (scanId, entryId) => invoke('storage_trash', { scanId, entryId }),
  }
}
