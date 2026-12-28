import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  forgetHeldMessage,
  noteHeldMessage,
  takeUnsentNotice,
} from '../apps/desktop/src/renderer/src/native-mail/compose/unsent-notice'
import {
  NativeMailCache,
  nativeMailKeys,
  recordOpenedMessage,
} from '../apps/desktop/src/renderer/src/native-mail-cache'
import { MailActivity } from '../apps/desktop/src/renderer/src/mail-activity'
import { NativeMailChanges } from '../apps/desktop/src/renderer/src/native-mail-changes'

const account = 'gmail-a'
const unread = (id: string, extra = {}) => ({
  id,
  threadId: 't',
  keywords: {},
  hasAttachment: false,
  ...extra,
})

describe('marking an opened message as read', () => {
  it('never blocks what the user does next, and the later change wins', () => {
    const changes = new NativeMailChanges()
    const target = { accountId: account, emailId: 'm', threadId: 't' }
    expect(changes.begin({ ...target, change: { read: true }, quiet: true })).toBeDefined()
    expect(changes.isBusy(account, unread('m'))).toBe(false)
    expect(changes.begin({ ...target, change: { read: false } })).toBeDefined()
    const body = changes.project(nativeMailKeys.message('gmail', account, 'm'), unread('m'))
    expect(body.keywords).toEqual({ $seen: false })
  })

  it('keeps the open conversation in place while marking it and its row', async () => {
    const cache = new NativeMailCache()
    const conversation = nativeMailKeys.conversation(account, 'm')
    const list = nativeMailKeys.list('gmail', account, 'inbox', 0, 50, '')
    cache.client.setQueryData(conversation, {
      messages: [unread('older', { threadId: 'all-mail' }), unread('m')],
      truncated: false,
    })
    cache.client.setQueryData(list, {
      position: 0,
      total: 2,
      emails: [unread('m', { threadSize: 2 }), unread('other', { threadId: 'x' })],
    })
    await recordOpenedMessage(cache, account, 'm', { threadId: 't', folderId: 'inbox' })
    const seen = (messages: { keywords?: Record<string, boolean> }[]) =>
      messages.map((message) => !!message.keywords?.$seen)
    const history = cache.client.getQueryData<{ messages: never[] }>(conversation)
    expect(seen(history!.messages)).toEqual([true, true])
    expect(seen(cache.client.getQueryData<{ emails: never[] }>(list)!.emails)).toEqual([
      true,
      false,
    ])
  })
})

describe('a message waiting to be sent', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('leaves no record when it is called back', () => {
    const activity = new MailActivity()
    const id = activity.start({ accountId: account, text: 'Sending message…' })
    activity.discard(id)
    expect(activity.getSnapshot()).toEqual([])
  })

  it('explains once that inlark closed before it went', () => {
    const saved = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
      removeItem: (key: string) => saved.delete(key),
    })
    const message = { subject: 'Hi', saved: true, files: 1, sendNow: vi.fn(), undo: vi.fn() }
    noteHeldMessage(account, message)
    expect(takeUnsentNotice('gmail-b')).toBeUndefined()
    expect(takeUnsentNotice(account)).toBe(
      'inlark closed before your last message was sent. It’s saved in Drafts. Attach its files again before sending.',
    )
    expect(takeUnsentNotice(account)).toBeUndefined()
    noteHeldMessage(account, message)
    forgetHeldMessage(account)
    expect(takeUnsentNotice(account)).toBeUndefined()
  })
})
