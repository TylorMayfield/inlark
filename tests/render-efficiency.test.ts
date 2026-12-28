import { afterEach, describe, expect, it, vi } from 'vitest'
import { NativeMailCache, nativeMailKeys } from '../apps/desktop/src/renderer/src/native-mail-cache'
import type { NativeBody } from '../apps/desktop/src/renderer/src/native-mail/contracts'
import { messageText } from '../apps/desktop/src/renderer/src/native-mail/formatting'

const convert = vi.hoisted(() => vi.fn((html: string) => html.replace(/<[^>]+>/g, '')))
vi.mock('../apps/desktop/node_modules/html-to-text', () => ({ convert }))

const message = (id: string, htmlBody = '<p>Hello</p>'): NativeBody => ({
  id,
  threadId: id,
  hasAttachment: false,
  htmlBody,
})
afterEach(() => {
  vi.useRealTimers()
  convert.mockClear()
})

describe('message text', () => {
  it('converts a saved message once, and again when its content is replaced', () => {
    const body = message('one')
    expect([messageText(body), messageText(body)]).toEqual(['Hello', 'Hello'])
    expect(convert).toHaveBeenCalledTimes(1)
    expect(messageText({ ...body, htmlBody: '<p>Changed</p>' })).toBe('Changed')
  })
})

describe('saving mail', () => {
  function setup() {
    vi.useFakeTimers()
    const write = vi.fn(async (_id: string, _snapshot: unknown) => {})
    const cache = new NativeMailCache({
      read: async () => undefined,
      write,
      remove: async () => {},
    })
    const receive = (id: string) =>
      cache.client.setQueryData(nativeMailKeys.message('gmail', 'account', id), message(id))
    return { cache, write, receive }
  }

  it('shares one save across a burst', async () => {
    const { cache, write, receive } = setup()
    for (let index = 0; index < 10; index++) {
      receive(String(index))
      await vi.advanceTimersByTimeAsync(400)
    }
    expect(write).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_500)
    expect(write).toHaveBeenCalledTimes(1)
    cache.client.clear()
  })

  it('still saves regularly while mail keeps arriving', async () => {
    const { cache, write, receive } = setup()
    for (let index = 0; index < 60; index++) {
      receive(String(index))
      await vi.advanceTimersByTimeAsync(500)
    }
    expect(write.mock.calls.length).toBeGreaterThanOrEqual(2)
    await cache.flush()
    cache.client.clear()
  })
})
