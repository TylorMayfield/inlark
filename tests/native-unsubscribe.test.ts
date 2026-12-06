import { afterEach, describe, expect, it, vi } from 'vitest'
import { NativeMailCache } from '../apps/desktop/src/renderer/src/native-mail-cache'
import {
  requestUnsubscribe,
  unsubscribeKey,
  type UnsubscribeRequest,
} from '../apps/desktop/src/renderer/src/native-mail/unsubscribe'

const target = {
  accountId: 'one',
  emailId: 'newsletter',
  host: 'lists.example.test',
  sender: 'The Weekly',
  subject: 'A little inspiration',
}
const caches: NativeMailCache[] = []
function cache() {
  const saved = new NativeMailCache({
    read: async () => undefined,
    write: async () => {},
    remove: async () => {},
  })
  caches.push(saved)
  return saved
}
const state = (saved: NativeMailCache, value = target) =>
  saved.client.getQueryData<UnsubscribeRequest>(unsubscribeKey(value))?.state
afterEach(async () => {
  for (const saved of caches.splice(0)) {
    await saved.flush()
    saved.client.clear()
  }
})

describe('mailing-list unsubscribe requests', () => {
  it('shares immediate pending and accepted states without submitting twice from list and reader', async () => {
    const saved = cache()
    let accept!: () => void
    const gmail = {
      unsubscribe: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            accept = resolve
          }),
      ),
    }
    const first = requestUnsubscribe(saved, gmail, target)
    expect(state(saved)).toBe('pending')
    expect(saved.activity.getSnapshot()[0]).toMatchObject({
      accountId: 'one',
      state: 'pending',
      subject: target.subject,
    })
    await requestUnsubscribe(saved, gmail, target)
    expect(gmail.unsubscribe).toHaveBeenCalledExactlyOnceWith(
      'one',
      'newsletter',
      'lists.example.test',
    )
    accept()
    await first
    expect(state(saved)).toBe('accepted')
    expect(saved.activity.getSnapshot()[0]).toMatchObject({
      state: 'success',
      text: 'Unsubscribe request sent to The Weekly.',
    })
    await requestUnsubscribe(saved, gmail, target)
    expect(gmail.unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('keeps a failure visible and allows an explicit retry', async () => {
    const saved = cache()
    const gmail = {
      unsubscribe: vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValue(undefined),
    }
    await requestUnsubscribe(saved, gmail, target)
    expect(state(saved)).toBe('error')
    expect(saved.activity.getSnapshot()[0]).toMatchObject({
      state: 'error',
      text: 'Couldn’t unsubscribe from The Weekly.',
    })
    expect(saved.activity.getSnapshot().some((item) => item.state === 'success')).toBe(false)
    await requestUnsubscribe(saved, gmail, target)
    expect(state(saved)).toBe('accepted')
    expect(gmail.unsubscribe).toHaveBeenCalledTimes(2)
    expect(saved.activity.getSnapshot()).toHaveLength(1)
    expect(saved.activity.getSnapshot()[0].state).toBe('success')
  })

  it('isolates accounts, messages and changed destinations and clears state on disconnect', async () => {
    const saved = cache()
    const gmail = { unsubscribe: vi.fn(async () => {}) }
    await requestUnsubscribe(saved, gmail, target)
    await requestUnsubscribe(saved, gmail, { ...target, accountId: 'two' })
    await requestUnsubscribe(saved, gmail, { ...target, emailId: 'another-newsletter' })
    await requestUnsubscribe(saved, gmail, { ...target, host: 'new-list.example.test' })
    expect(gmail.unsubscribe).toHaveBeenCalledTimes(4)
    await saved.remove('gmail', ['one'])
    expect(state(saved)).toBeUndefined()
    expect(state(saved, { ...target, accountId: 'two' })).toBe('accepted')
  })

  it('does not recreate removed account state when a disconnected request completes', async () => {
    const saved = cache()
    let accept!: () => void
    const gmail = {
      unsubscribe: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            accept = resolve
          }),
      ),
    }
    const request = requestUnsubscribe(saved, gmail, target)
    await saved.remove('gmail', ['one'])
    accept()
    await request
    expect(state(saved)).toBeUndefined()
  })

  it('does not let an old request overwrite a new request after reconnect', async () => {
    const saved = cache()
    const responses: (() => void)[] = []
    const gmail = {
      unsubscribe: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            responses.push(resolve)
          }),
      ),
    }
    const first = requestUnsubscribe(saved, gmail, target)
    await saved.remove('gmail', ['one'])
    const second = requestUnsubscribe(saved, gmail, target)
    responses[0]()
    await first
    expect(state(saved)).toBe('pending')
    responses[1]()
    await second
    expect(state(saved)).toBe('accepted')
  })
})
