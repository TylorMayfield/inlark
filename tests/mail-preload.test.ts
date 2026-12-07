import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  mailPreloadCount,
  setMailPreloadCount,
} from '../apps/desktop/src/renderer/src/native-mail/preload-count'
import { queryRecentNativeMessages } from '../apps/desktop/src/renderer/src/native-mail/precache'
import type { NativeList } from '../apps/desktop/src/renderer/src/native-mail/contracts'

describe('mail preload preference', () => {
  beforeEach(() => {
    const values = new Map<string, string>()
    vi.stubGlobal('window', new EventTarget())
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('defaults to twenty and saves a changed count, including Off', () => {
    expect(mailPreloadCount()).toBe(20)
    const changed = vi.fn(() => expect(mailPreloadCount()).toBe(100))
    window.addEventListener('native-mail-preload-count-changed', changed)
    expect(setMailPreloadCount(100)).toBe(true)
    expect(changed).toHaveBeenCalledOnce()
    window.removeEventListener('native-mail-preload-count-changed', changed)
    expect(localStorage.getItem('native-mail-preload-count')).toBe('100')
    expect(setMailPreloadCount(0)).toBe(true)
    expect(mailPreloadCount()).toBe(0)
  })

  it.each(['', 'bad', '-1', '25', '1.5', '1000000'])(
    'ignores corrupt or unsupported counts: %s',
    (value) => {
      localStorage.setItem('native-mail-preload-count', value)
      expect(mailPreloadCount()).toBe(20)
      expect(setMailPreloadCount(Number(value) || -1)).toBe(false)
      expect(localStorage.getItem('native-mail-preload-count')).toBe(value)
    },
  )

  it('preserves the saved preference and avoids notifying subscribers after a failed write', () => {
    expect(setMailPreloadCount(50)).toBe(true)
    const changed = vi.fn()
    window.addEventListener('native-mail-preload-count-changed', changed)
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('Storage full')
    })
    expect(setMailPreloadCount(200)).toBe(false)
    expect(mailPreloadCount()).toBe(50)
    expect(changed).not.toHaveBeenCalled()
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('Storage blocked')
      },
    })
    expect(mailPreloadCount()).toBe(20)
  })
})

describe('recent mail summary window', () => {
  const emails = Array.from({ length: 240 }, (_, index) => ({
    id: String(index),
    hasAttachment: false,
  }))

  it('loads two provider pages for a window of two hundred emails', async () => {
    const query = vi.fn(
      async (
        _account: string,
        _folder: string,
        position: number,
        limit: number,
      ): Promise<NativeList> => ({
        position,
        total: emails.length,
        emails: emails.slice(position, position + limit),
      }),
    )
    const result = await queryRecentNativeMessages({ query }, 'one', 'inbox', 200)
    expect(query.mock.calls).toEqual([
      ['one', 'inbox', 0, 100],
      ['one', 'inbox', 100, 100],
    ])
    expect(result).toEqual({ position: 0, total: emails.length, emails: emails.slice(0, 200) })
  })

  it('stops at the end of a short inbox without requesting another page', async () => {
    const query = vi.fn(async (): Promise<NativeList> => ({
      position: 0,
      total: 2,
      emails: emails.slice(0, 2),
    }))
    expect((await queryRecentNativeMessages({ query }, 'one', 'inbox', 200)).emails).toHaveLength(2)
    expect(query).toHaveBeenCalledOnce()
  })
})
