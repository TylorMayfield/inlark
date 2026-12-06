import { describe, expect, it, vi } from 'vitest'
import { createStorageServices } from '../apps/desktop/src/renderer/src/storage/services'
import { formatBytes, mapSegments, ringPath } from '../apps/desktop/src/renderer/src/storage/model'
import type {
  StorageEntry,
  StorageFolder,
} from '../apps/desktop/src/renderer/src/storage/contracts'

const entry = (id: number, bytes: number): StorageEntry => ({
  id,
  bytes,
  name: String(id),
  path: `/home/${id}`,
  kind: 'folder',
  files: 1,
  skipped: 0,
  canTrash: true,
})

describe('storage feature', () => {
  it('formats disk sizes without invalid or negative values', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(Number.NaN)).toBe('0 B')
    expect(formatBytes(-1)).toBe('0 B')
    expect(formatBytes(2500)).toBe('2.5 KB')
    expect(formatBytes(3500000000)).toBe('3.5 GB')
  })

  it('preserves measured proportions and leaves the unlisted remainder visible', () => {
    const folder = {
      entry: entry(0, 100),
      segments: [
        { entry: entry(1, 50), children: [entry(2, 20), entry(3, 10)] },
        { entry: entry(4, 30), children: [] },
        { entry: entry(5, 0), children: [] },
      ],
    } as unknown as StorageFolder
    const segments = mapSegments(folder)
    expect(segments).toHaveLength(2)
    expect(segments[0].end - segments[0].start).toBeCloseTo(Math.PI)
    expect(segments[1].end - segments[0].start).toBeCloseTo(Math.PI * 1.6)
    expect(segments[0].children[0].end - segments[0].children[0].start).toBeCloseTo(Math.PI * 0.4)
    expect(ringPath(96, 146, 0, Math.PI * 2)).not.toMatch(/NaN|Infinity/)
    expect(ringPath(96, 146, 0, 0)).toBe('')
    expect(mapSegments({ ...folder, entry: entry(0, 0) })).toEqual([])
  })

  it('sends only scan and entry identity for filesystem actions', async () => {
    const invoke = vi.fn(async () => ({}))
    const service = createStorageServices(invoke as never, true)
    await service.trash(7, 12)
    await service.reveal(7, 12)
    await service.folder(7, 3, 100)
    expect(invoke.mock.calls).toEqual([
      ['storage_trash', { scanId: 7, entryId: 12 }],
      ['storage_reveal', { scanId: 7, entryId: 12 }],
      ['storage_folder', { scanId: 7, entryId: 3, offset: 100 }],
    ])
  })
})
