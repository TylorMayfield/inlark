import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueryObserver } from '../apps/desktop/node_modules/@tanstack/react-query'
import {
  NativeMailCache,
  nativeMailKeys,
  nativeMailScope,
  updateNativeMessage,
  type NativeMailStorage,
} from '../apps/desktop/src/renderer/src/native-mail-cache'
import type { NativeBody, NativeList } from '../apps/desktop/src/renderer/src/jmap-native'
import { precacheNativeMessages } from '../apps/desktop/src/renderer/src/native-mail/precache'

// Parsing runs in a browser worker and has its own tests.
vi.mock('../apps/desktop/src/renderer/src/calendar-parser', () => ({
  readCalendarInvites: async () => [],
}))

const account = 'gmail-one'
const inbox = nativeMailKeys.list('gmail', account, 'inbox', 0, 30, '')
const bodyKey = nativeMailKeys.message('gmail', account, 'one')
const message: NativeBody = {
  id: 'one',
  threadId: 'thread-one',
  subject: 'Saved message',
  hasAttachment: false,
  keywords: {},
  textBody: 'This message is available offline.',
}
const page: NativeList = { position: 0, total: 1, emails: [message] }
const caches: NativeMailCache[] = []
function storage() {
  const records = new Map<string, unknown>()
  const store: NativeMailStorage = {
    read: vi.fn(async (id) => structuredClone(records.get(id))),
    write: vi.fn(async (id, snapshot) => {
      records.set(id, structuredClone(snapshot))
    }),
    remove: vi.fn(async (id) => {
      records.delete(id)
    }),
  }
  return { store, records }
}
function cache(store = storage().store) {
  const cache = new NativeMailCache(store)
  caches.push(cache)
  return cache
}
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
afterEach(async () => {
  for (const cache of caches.splice(0)) {
    await cache.flush()
    cache.client.clear()
  }
  vi.unstubAllGlobals()
})

describe('native mail cache', () => {
  it.each([0, 10, 50, 100, 200])('uses the saved preload count of %i', async (limit) => {
    vi.stubGlobal('localStorage', { getItem: () => String(limit) })
    const saved = cache()
    const emails = Array.from({ length: 220 }, (_, index) => ({ ...message, id: String(index) }))
    const fetch = vi.fn(async (_account: string, id: string) => ({ ...message, id }))
    await precacheNativeMessages({
      cache: saved,
      client: { message: fetch },
      provider: 'gmail',
      accountId: account,
      messages: emails,
      signal: new AbortController().signal,
    })
    expect(fetch).toHaveBeenCalledTimes(limit)
    expect(
      saved.client.getQueryData(nativeMailKeys.message('gmail', account, String(limit))),
    ).toBeUndefined()
  })

  it('persists a two-hundred-message preload window ahead of newer reading history', async () => {
    vi.stubGlobal('localStorage', { getItem: () => '200' })
    const { store } = storage()
    const saved = cache(store)
    saved.client.setQueryData(nativeMailKeys.folders('gmail', account), [
      { id: 'inbox', role: 'inbox', name: 'Inbox' },
    ])
    const emails = Array.from({ length: 200 }, (_, index) => ({ ...message, id: String(index) }))
    saved.client.setQueryData(nativeMailKeys.list('gmail', account, 'inbox', 0, 200, ''), {
      ...page,
      emails,
    })
    // The separately polled inbox page must not shrink the protected preload window.
    saved.client.setQueryData(inbox, { ...page, emails: emails.slice(0, 30) })
    for (const email of emails)
      saved.client.setQueryData(nativeMailKeys.message('gmail', account, email.id), email, {
        updatedAt: Date.now() - 60_000,
      })
    for (let index = 0; index < 85; index++)
      saved.client.setQueryData(nativeMailKeys.message('gmail', account, `old-${index}`), message)
    await saved.flush()
    const restarted = cache(store)
    await restarted.restore('gmail', [account])
    expect(restarted.client.getQueryCache().getAll()).toHaveLength(260)
    for (const email of emails)
      expect(
        restarted.client.getQueryData(nativeMailKeys.message('gmail', account, email.id)),
      ).toEqual(email)
  })

  it('readies invites with their emails, then earlier messages', async () => {
    const saved = cache()
    const file = { id: '2', filename: 'invite.ics', contentType: 'text/calendar', size: 300 }
    const emails = [
      { ...message, id: 'broken', attachments: [file] },
      { ...message, id: 'invite', attachments: [file] },
      { ...message, id: 'included', attachments: [{ ...file, data: btoa('BEGIN:VCALENDAR') }] },
      { ...message, id: 'thread', threadSize: 3 },
      { ...message, id: 'reply', subject: 'Re: Saved message', threadSize: 1 },
      { ...message, id: 'plain', threadSize: 1 },
    ]
    const order: string[] = []
    const gmail = {
      conversation: vi.fn(async (_account: string, id: string) => {
        order.push(`conversation ${id}`)
        return { emails: [], truncated: false }
      }),
      attachment: vi.fn(async (_account: string, id: string) => {
        order.push(`invite ${id}`)
        if (id === 'broken') throw new Error('unreadable')
        return { base64: btoa('BEGIN:VCALENDAR') }
      }),
      identities: vi.fn(async () => []),
    }
    const options = {
      cache: saved,
      client: {
        message: async (_account: string, id: string) => {
          order.push(`body ${id}`)
          return emails.find((email) => email.id === id)!
        },
      },
      provider: 'gmail' as const,
      accountId: account,
      messages: emails,
      signal: new AbortController().signal,
      gmail: gmail as never,
    }
    await precacheNativeMessages(options)
    expect(order.slice(0, 8).filter((step) => step.startsWith('body'))).toHaveLength(6)
    // An invite that came with its email is not asked for.
    expect(order.filter((step) => step.startsWith('invite')).sort()).toEqual([
      'invite broken',
      'invite invite',
    ])
    expect(order.slice(8).sort()).toEqual(['conversation reply', 'conversation thread'])
    for (const id of ['invite', 'included'])
      expect(saved.client.getQueryData(nativeMailKeys.invites(account, id))).toEqual([])
    // Another inbox update asks for nothing again, not even the unreadable invite.
    await precacheNativeMessages(options)
    expect(order).toHaveLength(10)
  })

  it('readies the small pictures inside an email, once', async () => {
    const saved = cache()
    const picture = (id: string, size: number) => ({
      id,
      filename: `${id}.png`,
      contentType: 'image/png',
      size,
      contentId: id,
    })
    const attachment = vi.fn(async () => ({ base64: '' }))
    const options = {
      cache: saved,
      client: {
        message: async () => ({
          ...message,
          htmlBody: '<img src="cid:logo"><img src="cid:photo">',
          attachments: [picture('logo', 5_000), picture('photo', 3_000_000), picture('unused', 10)],
        }),
      },
      provider: 'gmail' as const,
      accountId: account,
      messages: [message],
      signal: new AbortController().signal,
      gmail: { attachment } as never,
    }
    await precacheNativeMessages(options)
    await precacheNativeMessages(options)
    expect(attachment.mock.calls).toEqual([[account, 'one', 'logo']])
  })

  it('preloads only the newest twenty bodies, with two requests at a time, and reuses them on open', async () => {
    const { store } = storage()
    const saved = cache(store)
    const emails = Array.from({ length: 30 }, (_, index) => ({ ...message, id: String(index) }))
    const responses = emails.map(() => deferred<NativeBody>())
    const fetch = vi.fn((_account: string, id: string) => responses[Number(id)]!.promise)
    const warming = precacheNativeMessages({
      cache: saved,
      client: { message: fetch },
      provider: 'gmail',
      accountId: account,
      messages: emails,
      signal: new AbortController().signal,
    })
    expect(fetch.mock.calls).toEqual([
      [account, '0'],
      [account, '1'],
    ])
    // Opening a body while it warms joins the same request.
    const open = saved.client.fetchQuery({
      queryKey: nativeMailKeys.message('gmail', account, '0'),
      queryFn: () => fetch(account, '0'),
    })
    expect(fetch).toHaveBeenCalledTimes(2)
    for (let index = 0; index < 20; index += 2) {
      responses[index]!.resolve(emails[index]!)
      responses[index + 1]!.resolve(emails[index + 1]!)
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(Math.min(index + 4, 20)))
    }
    await warming
    expect(await open).toEqual(emails[0])
    await saved.flush()
    const restarted = cache(store)
    await restarted.restore('gmail', [account])
    for (let index = 0; index < 20; index++)
      expect(
        restarted.client.getQueryData(nativeMailKeys.message('gmail', account, String(index))),
      ).toEqual(emails[index])
    expect(
      saved.client.getQueryData(nativeMailKeys.message('gmail', account, '20')),
    ).toBeUndefined()
  })

  it('skips cached bodies even after they become stale, deduplicates IDs, and isolates accounts and providers', async () => {
    const saved = cache()
    saved.client.setQueryData(bodyKey, message, { updatedAt: Date.now() - 120_000 })
    const fetch = vi.fn(async (_account: string, _id: string) => message)
    const warm = (provider: 'gmail' | 'jmap', accountId: string) =>
      precacheNativeMessages({
        cache: saved,
        client: { message: fetch },
        provider,
        accountId,
        messages: [message, message],
        signal: new AbortController().signal,
      })
    await warm('gmail', account)
    expect(fetch).not.toHaveBeenCalled()
    await warm('gmail', 'other')
    await warm('jmap', account)
    expect(fetch.mock.calls).toEqual([
      ['other', 'one'],
      [account, 'one'],
    ])
  })

  it('can retry missing bodies on an unchanged Inbox refresh using its successful update timestamp', async () => {
    const saved = cache()
    saved.client.setQueryData(inbox, page, { updatedAt: Date.now() - 120_000 })
    const fetch = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValue(message)
    const warm = () =>
      precacheNativeMessages({
        cache: saved,
        client: { message: fetch },
        provider: 'gmail',
        accountId: account,
        messages: page.emails,
        signal: new AbortController().signal,
      })
    await warm()
    expect(saved.client.getQueryData(bodyKey)).toBeUndefined()
    const observer = new QueryObserver(saved.client, {
      queryKey: inbox,
      queryFn: async () => structuredClone(page),
      enabled: false,
    })
    let updatedAt = observer.getCurrentResult().dataUpdatedAt
    let retry: Promise<void> | undefined
    const unsubscribe = observer.subscribe((result) => {
      if (result.dataUpdatedAt === updatedAt) return
      updatedAt = result.dataUpdatedAt
      retry = warm()
    })
    try {
      await observer.refetch()
      await retry
      // React Query retains the same list object, but still reports the new successful fetch.
      expect(saved.client.getQueryData(inbox)).toBe(page)
      expect(fetch).toHaveBeenCalledTimes(2)
      expect(saved.client.getQueryData(bodyKey)).toEqual(message)
    } finally {
      unsubscribe()
    }
  })

  it('slides the warm group as new mail arrives without redownloading the previous nineteen', async () => {
    const saved = cache()
    const emails = Array.from({ length: 20 }, (_, index) => ({ ...message, id: String(index) }))
    const fetch = vi.fn(async (_account: string, id: string) => ({ ...message, id }))
    const warm = (messages: NativeBody[]) =>
      precacheNativeMessages({
        cache: saved,
        client: { message: fetch },
        provider: 'gmail',
        accountId: account,
        messages,
        signal: new AbortController().signal,
      })
    await warm(emails)
    await warm([{ ...message, id: 'new' }, ...emails])
    expect(fetch).toHaveBeenCalledTimes(21)
    expect(fetch).toHaveBeenLastCalledWith(account, 'new')
    expect(saved.client.getQueryData(nativeMailKeys.message('gmail', account, 'new'))).toBeDefined()
    expect(saved.client.getQueryData(nativeMailKeys.message('gmail', account, '19'))).toBeDefined()
  })

  it('stops queued preloads on navigation cleanup and purges in-flight results on disconnect', async () => {
    const { store, records } = storage()
    const saved = cache(store)
    const response = deferred<NativeBody>()
    const fetch = vi.fn(() => response.promise)
    const controller = new AbortController()
    const warming = precacheNativeMessages({
      cache: saved,
      client: { message: fetch },
      provider: 'gmail',
      accountId: account,
      messages: [message, { ...message, id: 'two' }, { ...message, id: 'three' }],
      signal: controller.signal,
    })
    controller.abort()
    await saved.remove('gmail', [account])
    response.resolve(message)
    await warming
    await saved.flush()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(saved.client.getQueryData(bodyKey)).toBeUndefined()
    expect(records.has(account)).toBe(false)
  })

  it('stops scheduling bodies after leaving the account without cancelling a shared reader request', async () => {
    const saved = cache()
    const response = deferred<NativeBody>()
    const fetch = vi.fn(() => response.promise)
    const controller = new AbortController()
    const warming = precacheNativeMessages({
      cache: saved,
      client: { message: fetch },
      provider: 'gmail',
      accountId: account,
      messages: [message, { ...message, id: 'two' }, { ...message, id: 'three' }],
      signal: controller.signal,
    })
    const opened = saved.client.fetchQuery({ queryKey: bodyKey, queryFn: fetch })
    controller.abort()
    response.resolve(message)
    await warming
    expect(await opened).toEqual(message)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(
      saved.client.getQueryData(nativeMailKeys.message('gmail', account, 'three')),
    ).toBeUndefined()
  })

  it('stops quietly after a network failure and skips messages with pending mutations', async () => {
    const saved = cache()
    saved.changes.begin({
      accountId: account,
      emailId: 'one',
      threadId: message.threadId,
      change: { read: true },
    })
    const fetch = vi.fn(async () => {
      throw new Error('Offline')
    })
    await expect(
      precacheNativeMessages({
        cache: saved,
        client: { message: fetch },
        provider: 'gmail',
        accountId: account,
        messages: [
          message,
          ...Array.from({ length: 30 }, (_, index) => ({
            ...message,
            id: String(index),
            threadId: String(index),
          })),
        ],
        signal: new AbortController().signal,
      }),
    ).resolves.toBeUndefined()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(saved.client.getQueryData(bodyKey)).toBeUndefined()
  })

  it('reuses fresh Inbox pages after visiting another folder without another Google request', async () => {
    const { client } = cache()
    const fetch = vi.fn(async () => page)
    const options = { queryKey: inbox, queryFn: fetch }
    await client.fetchQuery(options)
    await client.fetchQuery({
      queryKey: nativeMailKeys.list('gmail', account, 'sent', 0, 30, ''),
      queryFn: async () => ({ position: 0, total: 0, emails: [] }),
    })
    expect(client.getQueryData(inbox)).toEqual(page)
    expect(await client.fetchQuery(options)).toEqual(page)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('keeps saved messages available while one deduplicated background refresh is pending', async () => {
    const { client } = cache()
    client.setQueryData(inbox, page)
    await client.invalidateQueries({ queryKey: inbox, refetchType: 'none' })
    const response = deferred<NativeList>()
    const fetch = vi.fn(() => response.promise)
    const first = client.fetchQuery({ queryKey: inbox, queryFn: fetch })
    const second = client.fetchQuery({ queryKey: inbox, queryFn: fetch })
    expect(client.getQueryData(inbox)).toEqual(page)
    expect(client.isFetching({ queryKey: inbox })).toBe(1)
    expect(fetch).toHaveBeenCalledTimes(1)
    const updated = { ...page, total: 2 }
    response.resolve(updated)
    await Promise.all([first, second])
    expect(client.getQueryData(inbox)).toEqual(updated)
  })

  it('retains the last good messages when Google fails and after a restart', async () => {
    const { store } = storage()
    const first = cache(store)
    first.client.setQueryData(inbox, page)
    await first.client.invalidateQueries({ queryKey: inbox, refetchType: 'none' })
    await expect(
      first.client.fetchQuery({
        queryKey: inbox,
        queryFn: async () => {
          throw new Error('Offline')
        },
      }),
    ).rejects.toThrow('Offline')
    expect(first.client.getQueryData(inbox)).toEqual(page)
    await first.flush()
    const restarted = cache(store)
    await restarted.restore('gmail', [account])
    expect(restarted.client.getQueryData(inbox)).toEqual(page)
    expect(restarted.client.getQueryState(inbox)?.status).toBe('success')
    expect(restarted.client.getQueryState(inbox)?.isInvalidated).toBe(true)
  })

  it('restores folders, pages, and opened message bodies before making a network request', async () => {
    const { store } = storage()
    const first = cache(store)
    const folders = [{ id: 'inbox', name: 'Inbox', role: 'inbox' }]
    first.client.setQueryData(nativeMailKeys.folders('gmail', account), folders)
    first.client.setQueryData(inbox, page)
    first.client.setQueryData(bodyKey, message)
    await first.flush()
    const restarted = cache(store)
    await restarted.restore('gmail', [account])
    expect(restarted.client.getQueryData(nativeMailKeys.folders('gmail', account))).toEqual(folders)
    expect(restarted.client.getQueryData(inbox)).toEqual(page)
    expect(restarted.client.getQueryData(bodyKey)).toEqual(message)
  })

  it('isolates accounts, folders, pages, and searches and never persists draft or credential queries', async () => {
    const { store } = storage()
    const first = cache(store)
    first.client.setQueryData(inbox, page)
    first.client.setQueryData(nativeMailKeys.list('gmail', 'gmail-two', 'inbox', 0, 30, ''), {
      ...page,
      emails: [{ ...message, subject: 'Private second account' }],
    })
    first.client.setQueryData([...nativeMailScope('gmail', account), 'draft'], 'private draft')
    first.client.setQueryData(['credentials', account], 'secret')
    await first.flush()
    const restarted = cache(store)
    await restarted.restore('gmail', [account])
    expect(restarted.client.getQueryCache().getAll()).toHaveLength(1)
    for (const key of [
      nativeMailKeys.list('gmail', 'gmail-two', 'inbox', 0, 30, ''),
      nativeMailKeys.list('gmail', account, 'sent', 0, 30, ''),
      nativeMailKeys.list('gmail', account, 'inbox', 1, 30, ''),
      nativeMailKeys.list('gmail', account, 'inbox', 0, 30, 'from:someone'),
    ])
      expect(restarted.client.getQueryData(key)).toBeUndefined()
  })

  it('updates confirmed read state throughout cached lists, bodies, and conversations', async () => {
    const saved = cache()
    saved.client.setQueryData(inbox, page)
    saved.client.setQueryData(bodyKey, message)
    const conversation = nativeMailKeys.conversation(account, 'one')
    saved.client.setQueryData(conversation, { messages: [message], truncated: false })
    await updateNativeMessage(saved, account, 'one', { read: true })
    expect(saved.client.getQueryData<NativeList>(inbox)?.emails[0]?.keywords?.$seen).toBe(true)
    expect(saved.client.getQueryData<NativeBody>(bodyKey)?.keywords?.$seen).toBe(true)
    expect(saved.client.getQueryData(conversation)).toMatchObject({
      messages: [{ keywords: { $seen: true } }],
    })
  })

  it('removes confirmed archived messages from Inbox without removing them from All Mail', async () => {
    const saved = cache()
    const allMail = nativeMailKeys.list('gmail', account, 'all', 0, 30, '')
    saved.client.setQueryData(inbox, page)
    saved.client.setQueryData(allMail, page)
    await updateNativeMessage(saved, account, 'one', { archive: true, folderId: 'inbox' })
    expect(saved.client.getQueryData(inbox)).toEqual({ ...page, total: 0, emails: [] })
    expect(saved.client.getQueryData(allMail)).toEqual(page)
    expect(saved.client.getQueryState(allMail)?.isInvalidated).toBe(true)
  })

  it('updates confirmed stars without changing read flags or another account', async () => {
    const saved = cache()
    const seen = { ...message, keywords: { $seen: true } }
    const otherAccount = nativeMailKeys.list('gmail', 'gmail-two', 'inbox', 0, 30, '')
    saved.client.setQueryData(inbox, { ...page, emails: [seen] })
    saved.client.setQueryData(bodyKey, seen)
    saved.client.setQueryData(otherAccount, page)
    await updateNativeMessage(saved, account, 'one', { starred: true })
    expect(saved.client.getQueryData<NativeList>(inbox)?.emails[0]?.keywords).toEqual({
      $seen: true,
      $flagged: true,
    })
    expect(saved.client.getQueryData<NativeBody>(bodyKey)?.keywords).toEqual({
      $seen: true,
      $flagged: true,
    })
    expect(saved.client.getQueryData(otherAccount)).toEqual(page)
    await updateNativeMessage(saved, account, 'one', { starred: false })
    expect(saved.client.getQueryData<NativeList>(inbox)?.emails[0]?.keywords?.$flagged).toBe(false)
  })

  it('removes a trashed grouped row despite a different latest message without hiding other conversations', async () => {
    const saved = cache()
    const newer = { ...message, id: 'newer', threadSize: 2 }
    const unrelated = { ...message, id: 'unrelated', threadId: 'other-thread' }
    saved.client.setQueryData(inbox, { ...page, total: 2, emails: [newer, unrelated] })
    const sent = nativeMailKeys.list('gmail', account, 'sent', 0, 30, '')
    saved.client.setQueryData(sent, { ...page, emails: [newer] })
    await updateNativeMessage(
      saved,
      account,
      'one',
      { trash: true, folderId: 'inbox' },
      { threadId: message.threadId, folderId: 'inbox' },
    )
    expect(saved.client.getQueryData(inbox)).toEqual({ ...page, total: 1, emails: [unrelated] })
    expect(saved.client.getQueryData<NativeList>(sent)?.emails).toEqual([newer])
    expect(saved.client.getQueryState(sent)?.isInvalidated).toBe(true)
  })

  it('drops uncertain grouped history flags while retaining the confirmed row and unrelated cached mail', async () => {
    const saved = cache()
    const sibling = { ...message, id: 'sibling' }
    const offSource = { ...message, id: 'all-mail-copy' }
    const unrelated = { ...message, id: 'unrelated', threadId: 'other-thread' }
    const siblingKey = nativeMailKeys.message('gmail', account, sibling.id)
    const unrelatedKey = nativeMailKeys.message('gmail', account, unrelated.id)
    const historyKey = nativeMailKeys.conversation(account, message.id)
    saved.client.setQueryData(inbox, { ...page, emails: [{ ...message, threadSize: 2 }] })
    saved.client.setQueryData(bodyKey, message)
    saved.client.setQueryData(siblingKey, sibling)
    saved.client.setQueryData(unrelatedKey, unrelated)
    saved.client.setQueryData(historyKey, { messages: [message, offSource], truncated: false })
    await updateNativeMessage(
      saved,
      account,
      message.id,
      { starred: true },
      { threadId: message.threadId, folderId: 'inbox' },
    )
    expect(saved.client.getQueryData<NativeList>(inbox)?.emails[0]?.keywords?.$flagged).toBe(true)
    expect(saved.client.getQueryData<NativeBody>(bodyKey)?.keywords?.$flagged).toBe(true)
    expect(saved.client.getQueryData(siblingKey)).toBeUndefined()
    expect(saved.client.getQueryData(historyKey)).toBeUndefined()
    expect(saved.client.getQueryData(unrelatedKey)).toEqual(unrelated)
  })

  it('purges a disconnected account and ignores replies from its cancelled requests', async () => {
    const { store, records } = storage()
    const saved = cache(store)
    saved.client.setQueryData(inbox, page)
    await saved.flush()
    await saved.client.invalidateQueries({ queryKey: inbox, refetchType: 'none' })
    const response = deferred<NativeList>()
    const fetch = saved.client.fetchQuery({ queryKey: inbox, queryFn: () => response.promise })
    const result = fetch.catch(() => {})
    await saved.remove('gmail', [account])
    response.resolve(page)
    await result
    await saved.flush()
    expect(saved.client.getQueryData(inbox)).toBeUndefined()
    expect(records.has(account)).toBe(false)
    const restarted = cache(store)
    await restarted.restore('gmail', [account])
    expect(restarted.client.getQueryData(inbox)).toBeUndefined()
  })

  it('does not restore a disconnected account when a slow disk read finishes late', async () => {
    const disk = storage()
    const saved = cache(disk.store)
    saved.client.setQueryData(inbox, page)
    await saved.flush()
    const snapshot = disk.records.get(account)
    const read = deferred<unknown>()
    disk.store.read = () => read.promise
    const restarted = cache(disk.store)
    const restoring = restarted.restore('gmail', [account])
    await restarted.remove('gmail', [account])
    read.resolve(snapshot)
    await restoring
    expect(restarted.client.getQueryData(inbox)).toBeUndefined()
  })

  it('treats damaged or unavailable storage as a cache miss', async () => {
    const disk = storage()
    disk.records.set(account, { version: 1, state: { queries: 'broken' } })
    const saved = cache(disk.store)
    await expect(saved.restore('gmail', [account])).resolves.toBeUndefined()
    disk.store.read = async () => {
      throw new Error('Storage blocked')
    }
    await expect(saved.restore('gmail', [account])).resolves.toBeUndefined()
    saved.client.setQueryData(inbox, page)
    disk.store.write = async () => {
      throw new Error('Quota full')
    }
    await expect(saved.flush()).resolves.toBeUndefined()
    expect(saved.client.getQueryData(inbox)).toEqual(page)
  })

  it('bounds disk history and drops mail older than seven days', async () => {
    const { store } = storage()
    const saved = cache(store)
    for (let index = 0; index < 85; index++)
      saved.client.setQueryData(nativeMailKeys.message('gmail', account, String(index)), message)
    const expired = nativeMailKeys.message('gmail', account, 'expired')
    saved.client.setQueryData(expired, message, { updatedAt: Date.now() - 8 * 86400_000 })
    await saved.flush()
    const restarted = cache(store)
    await restarted.restore('gmail', [account])
    expect(restarted.client.getQueryCache().getAll()).toHaveLength(80)
    expect(restarted.client.getQueryData(expired)).toBeUndefined()
  })

  it('retains folders and the first Inbox page when newer message history exceeds the query limit', async () => {
    const { store } = storage()
    const saved = cache(store)
    const folders = nativeMailKeys.folders('gmail', account)
    saved.client.setQueryData(folders, [{ id: 'inbox', role: 'inbox', name: 'Inbox' }], {
      updatedAt: Date.now() - 60_000,
    })
    saved.client.setQueryData(inbox, page, { updatedAt: Date.now() - 60_000 })
    for (let index = 0; index < 85; index++)
      saved.client.setQueryData(nativeMailKeys.message('gmail', account, String(index)), message)
    await saved.flush()
    const restarted = cache(store)
    await restarted.restore('gmail', [account])
    expect(restarted.client.getQueryCache().getAll()).toHaveLength(80)
    expect(restarted.client.getQueryData(folders)).toEqual([
      { id: 'inbox', role: 'inbox', name: 'Inbox' },
    ])
    expect(restarted.client.getQueryData(inbox)).toEqual(page)
  })

  it('retains the newest twenty Inbox bodies ahead of more recently opened older mail', async () => {
    const { store } = storage()
    const saved = cache(store)
    saved.client.setQueryData(nativeMailKeys.folders('gmail', account), [
      { id: 'inbox', role: 'inbox', name: 'Inbox' },
    ])
    const emails = Array.from({ length: 30 }, (_, index) => ({ ...message, id: String(index) }))
    saved.client.setQueryData(inbox, { ...page, emails })
    for (const email of emails.slice(0, 20))
      saved.client.setQueryData(nativeMailKeys.message('gmail', account, email.id), email, {
        updatedAt: Date.now() - 60_000,
      })
    for (let index = 0; index < 85; index++)
      saved.client.setQueryData(nativeMailKeys.message('gmail', account, `old-${index}`), message)
    await saved.flush()
    const restarted = cache(store)
    await restarted.restore('gmail', [account])
    expect(restarted.client.getQueryCache().getAll()).toHaveLength(80)
    for (const email of emails.slice(0, 20))
      expect(
        restarted.client.getQueryData(nativeMailKeys.message('gmail', account, email.id)),
      ).toEqual(email)
  })

  it('evicts large bodies before the folders and Inbox needed for offline startup', async () => {
    const { store, records } = storage()
    const saved = cache(store)
    const folders = nativeMailKeys.folders('gmail', account)
    saved.client.setQueryData(folders, [{ id: 'inbox', role: 'inbox', name: 'Inbox' }], {
      updatedAt: Date.now() - 60_000,
    })
    saved.client.setQueryData(inbox, page, { updatedAt: Date.now() - 60_000 })
    for (let index = 0; index < 3; index++)
      saved.client.setQueryData(nativeMailKeys.message('gmail', account, String(index)), {
        ...message,
        textBody: 'x'.repeat(9_000_000),
      })
    await saved.flush()
    expect(JSON.stringify(records.get(account)).length).toBeLessThan(25_000_000)
    const restarted = cache(store)
    await restarted.restore('gmail', [account])
    expect(restarted.client.getQueryData(folders)).toBeDefined()
    expect(restarted.client.getQueryData(inbox)).toEqual(page)
    expect(restarted.client.getQueryCache().getAll()).toHaveLength(4)
  })

  it('keeps JMAP caches in memory without persisting server-local account IDs', async () => {
    const { store } = storage()
    const saved = cache(store)
    const key = nativeMailKeys.list('jmap', 'same-id', 'inbox', 0, 30, '')
    saved.client.setQueryData(key, page)
    await saved.flush()
    await saved.restore('jmap', ['same-id'])
    expect(saved.client.getQueryData(key)).toEqual(page)
    expect(store.read).not.toHaveBeenCalled()
    expect(store.write).not.toHaveBeenCalled()
  })
})
