import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NoteChange, NotePage } from '../apps/desktop/src/renderer/src/notes/contracts'
import {
  fileKind,
  linkedFile,
  linkedPage,
  noteTree,
  pageHref,
  pagesNamed,
  visibleRows,
} from '../apps/desktop/src/renderer/src/notes/model'
import { NoteSaver } from '../apps/desktop/src/renderer/src/notes/saver'
import { createNotesServices } from '../apps/desktop/src/renderer/src/notes/services'

const page = (id: string, change: Partial<NotePage> = {}): NotePage => ({
  id,
  title: id,
  icon: null,
  parent: null,
  order: 0,
  starred: false,
  created: '2026-12-01T00:00:00Z',
  updated: '2026-12-01T00:00:00Z',
  deleted: null,
  preview: '',
  links: [],
  ...change,
})

describe('the page tree', () => {
  it('shows open pages in order, each under its parent', () => {
    const tree = noteTree([
      page('b', { order: 2 }),
      page('a', { order: 1 }),
      page('a2', { parent: 'a', order: 2 }),
      page('a1', { parent: 'a', order: 1 }),
      page('deep', { parent: 'a1' }),
    ])
    expect(visibleRows(tree, new Set(['a'])).map((row) => [row.page.id, row.depth])).toEqual([
      ['a', 0],
      ['a1', 1],
      ['a2', 1],
      ['b', 0],
    ])
    expect(tree.above('deep').map(({ id }) => id)).toEqual(['a', 'a1'])
    expect(tree.within('deep', 'a')).toBe(true)
    expect(tree.within('a', 'deep')).toBe(false)
  })

  it('keeps every page in reach when a parent is gone, in Trash, or inside itself', () => {
    const pages = [
      page('orphan', { parent: 'missing' }),
      page('gone', { deleted: '2026-12-02T00:00:00Z' }),
      page('left', { parent: 'gone' }),
      page('x', { parent: 'y' }),
      page('y', { parent: 'x' }),
      page('self', { parent: 'self' }),
      page('below', { parent: 'y' }),
    ]
    const tree = noteTree(pages)
    const all = visibleRows(tree, new Set(pages.map(({ id }) => id))).map((row) => row.page.id)
    expect(all.sort()).toEqual(['below', 'left', 'orphan', 'self', 'x', 'y'])
  })
})

describe('finding and naming', () => {
  it('finds pages by every word, best and newest first', () => {
    const pages = [
      page('1', { title: 'My trip notes', updated: '2026-12-05T00:00:00Z' }),
      page('2', { title: 'Trip to the lake' }),
      page('3', { title: 'Trip plans', deleted: '2026-12-05T00:00:00Z' }),
      page('4', { title: 'Groceries' }),
    ]
    expect(pagesNamed(pages, 'TRIP').map(({ id }) => id)).toEqual(['2', '1'])
    expect(pagesNamed(pages, 'notes my').map(({ id }) => id)).toEqual(['1'])
  })

  it('tells pages, files and web addresses apart', () => {
    expect(linkedPage(pageHref("a (1)'s"))).toBe("a (1)'s")
    for (const other of ['https://example.com/a.md', '../a.md', 'a.txt', '%E0.md', '#a.md'])
      expect(linkedPage(other)).toBeUndefined()
    expect(linkedFile('../files/ab.png')).toBe('ab.png')
    expect(linkedFile('../files/../../secret.png')).toBeUndefined()
    expect(linkedFile('https://example.com/a.png')).toBeUndefined()
    expect([fileKind('A.JPG'), fileKind('b.mov'), fileKind('c.pdf'), fileKind('d.exe')]).toEqual([
      'image',
      'video',
      'pdf',
      undefined,
    ])
  })
})

describe('saving an open page', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  const text = (body: string): NoteChange => ({ title: 'T', icon: null, body })
  const told = () => ({ saved: vi.fn(), failed: vi.fn() })

  it('waits for a pause, then saves only the latest text', async () => {
    const save = vi.fn(async (id: string) => ({ page: page(id), rev: 'r2', copied: false }))
    const saver = new NoteSaver('p', 'r1', save, told())
    saver.change(() => text('a'))
    await vi.advanceTimersByTimeAsync(300)
    saver.change(() => text('ab'))
    expect(save).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(400)
    expect(save.mock.calls).toEqual([['p', 'r1', text('ab')]])
    expect(saver.settled).toBe(true)
  })

  it('saves one at a time, each on top of the one before', async () => {
    const finish: (() => void)[] = []
    let count = 1
    const save = vi.fn(
      (id: string) =>
        new Promise<{ page: NotePage; rev: string; copied: boolean }>((resolve) =>
          finish.push(() => resolve({ page: page(id), rev: `r${++count}`, copied: false })),
        ),
    )
    const saver = new NoteSaver('p', 'r1', save, told())
    saver.change(() => text('a'))
    const all = saver.flush()
    saver.change(() => text('ab'))
    void saver.flush()
    expect(save).toHaveBeenCalledTimes(1)
    finish[0]!()
    await vi.advanceTimersByTimeAsync(0)
    expect(save).toHaveBeenLastCalledWith('p', 'r2', text('ab'))
    finish[1]!()
    expect(await all).toBe(true)
  })

  it('keeps what could not be saved and tries again', async () => {
    const save = vi
      .fn()
      .mockRejectedValueOnce({ kind: 'other', message: 'Full' })
      .mockResolvedValue({ page: page('p'), rev: 'r2', copied: false })
    const tell = told()
    const saver = new NoteSaver('p', 'r1', save, tell)
    saver.change(() => text('a'))
    expect(await saver.flush()).toBe(false)
    expect(saver.settled).toBe(false)
    expect(tell.failed).toHaveBeenLastCalledWith({ kind: 'other', message: 'Full' })
    await vi.advanceTimersByTimeAsync(5000)
    expect(save).toHaveBeenLastCalledWith('p', 'r1', text('a'))
    expect(tell.failed).toHaveBeenLastCalledWith(null)
    expect(saver.settled).toBe(true)
  })

  it('goes on in the new page when the old one had changed elsewhere', async () => {
    const save = vi.fn(async () => ({ page: page('copy'), rev: 'c1', copied: true }))
    const tell = told()
    const saver = new NoteSaver('p', 'r1', save, tell)
    saver.change(() => text('a'))
    await saver.flush()
    expect(tell.saved).toHaveBeenCalledWith(page('copy'), true, text('a'))
    saver.change(() => text('b'))
    await saver.flush()
    expect(save).toHaveBeenLastCalledWith('copy', 'c1', text('b'))
  })
})

describe('adding a file', () => {
  const services = (invoke: (command: string, args?: unknown, options?: unknown) => unknown) =>
    createNotesServices(
      (async (command: string, args?: unknown, options?: unknown) =>
        invoke(command, args, options)) as Parameters<typeof createNotesServices>[0],
      () => null,
      (path) => 'asset:' + path,
    )

  it('sends a long file in parts', async () => {
    const parts: number[] = []
    const progress: number[] = []
    const file = new File([new Uint8Array(9 * 1024 * 1024)], 'Clip.mp4')
    const added = await services((command, args, options) => {
      if (command === 'notes_file_begin') {
        expect(args).toEqual({ name: 'Clip.mp4', length: file.size })
        return 'one'
      }
      if (command === 'notes_file_append') {
        expect(options).toEqual({ headers: { 'x-file': 'one' } })
        parts.push((args as Uint8Array).length)
      }
      return command === 'notes_file_finish' ? { file: 'ab.mp4' } : undefined
    }).addFile(file, (done) => progress.push(done), new AbortController().signal)
    expect(added).toBe('ab.mp4')
    expect(parts).toEqual([4, 4, 1].map((size) => size * 1024 * 1024))
    expect(progress.at(-1)).toBe(1)
  })

  it('cleans up after a file that was stopped', async () => {
    const called: string[] = []
    const control = new AbortController()
    const adding = services((command) => {
      called.push(command)
      if (command === 'notes_file_append') control.abort()
      return 'one'
    }).addFile(new File(['abc'], 'a.png'), () => undefined, control.signal)
    await expect(adding).rejects.toThrow()
    expect(called).toEqual(['notes_file_begin', 'notes_file_append', 'notes_file_cancel'])
  })
})
