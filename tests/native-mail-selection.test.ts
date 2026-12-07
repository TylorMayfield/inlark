import { describe, expect, it, vi } from 'vitest'
import {
  bulkMailResult,
  mailChangeErrorDetail,
  runMailBatch,
  selectionActions,
} from '../apps/desktop/src/renderer/src/native-mail-selection'
import type { NativeMessage } from '../apps/desktop/src/renderer/src/jmap-native'

const message = (id: string, seen = false, starred = false): NativeMessage => ({
  id,
  threadId: `thread-${id}`,
  hasAttachment: false,
  keywords: { $seen: seen, $flagged: starred },
})

describe('native inbox bulk actions', () => {
  it('uses a consistent explicit state for mixed read and star selections', () => {
    expect(selectionActions([message('a', true, true), message('b')])).toEqual({
      read: 'read',
      star: 'star',
    })
    expect(selectionActions([message('a', true, true), message('b', true, true)])).toEqual({
      read: 'unread',
      star: 'unstar',
    })
  })

  it('keeps failed targets separate and continues after a rejection', async () => {
    const items = ['a', 'b', 'c', 'd'].map((id) => message(id))
    const visited: string[] = []
    const progress = vi.fn()
    const result = await runMailBatch(
      items,
      async (item) => {
        visited.push(item.id)
        if (item.id === 'b') throw new Error('Not confirmed')
      },
      progress,
    )
    expect(visited.sort()).toEqual(['a', 'b', 'c', 'd'])
    expect(result.failed).toEqual(new Set(['b']))
    expect(result.errors.get('b')).toEqual(new Error('Not confirmed'))
    expect(result.succeeded).toEqual(new Set(['a', 'c', 'd']))
    expect(progress.mock.calls.map(([completed]) => completed)).toEqual([1, 2, 3, 4])
    expect(bulkMailResult('trash', result.succeeded.size, result.failed.size)).toBe(
      '3 conversations moved to Trash. Couldn’t move 1 conversation to Trash.',
    )
  })

  it('reports confirmed moves separately from changes Gmail could not confirm', () => {
    expect(bulkMailResult('trash', 8, 1)).toBe(
      '8 conversations moved to Trash. Couldn’t move 1 conversation to Trash.',
    )
    expect(bulkMailResult('trash', 0, 2)).toBe('Couldn’t move 2 conversations to Trash.')
    expect(bulkMailResult('trash', 1, 0)).toBe('1 conversation moved to Trash.')
  })

  it('names the requested change for single messages and other bulk actions', () => {
    expect(bulkMailResult('read', 0, 1, 'message')).toBe('Couldn’t mark 1 message as read.')
    expect(bulkMailResult('archive', 1, 2)).toBe(
      '1 conversation archived. Couldn’t archive 2 conversations.',
    )
    expect(bulkMailResult('unstar', 0, 2)).toBe('Couldn’t unstar 2 conversations.')
  })

  it('preserves real provider errors, including native IPC string rejections', () => {
    expect(
      mailChangeErrorDetail([
        'This Gmail folder is read-only. No messages were changed.',
        new Error('Connect your Gmail account first.'),
        'Connect your Gmail account first.',
      ]),
    ).toBe(
      'This Gmail folder is read-only. No messages were changed. Connect your Gmail account first.',
    )
    expect(mailChangeErrorDetail([undefined, {}, ' '])).toBe('Gmail couldn’t confirm this change.')
  })

  it('bounds concurrent work and serializes rows belonging to the same conversation', async () => {
    const items = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => message(id))
    items[1].threadId = items[0].threadId
    let active = 0
    let maximum = 0
    const threads = new Set<string>()
    const result = await runMailBatch(items, async (item) => {
      expect(threads.has(item.threadId)).toBe(false)
      threads.add(item.threadId)
      active++
      maximum = Math.max(maximum, active)
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      active--
      threads.delete(item.threadId)
    })
    expect(maximum).toBeLessThanOrEqual(3)
    expect(maximum).toBeGreaterThan(1)
    expect(result.failed.size).toBe(0)
    expect(result.succeeded.size).toBe(items.length)
  })

  it('handles an empty selection without invoking a mutation', async () => {
    const run = vi.fn()
    expect(await runMailBatch([], run)).toEqual({
      succeeded: new Set(),
      failed: new Set(),
      errors: new Map(),
    })
    expect(run).not.toHaveBeenCalled()
  })
})
