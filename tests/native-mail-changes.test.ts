import { afterEach, describe, expect, it } from 'vitest'
import { runMailBatch } from '../apps/desktop/src/renderer/src/native-mail-selection'
import { nativeMessageTarget } from '../apps/desktop/src/renderer/src/native-mail/mutations'
import { NativeMailChanges } from '../apps/desktop/src/renderer/src/native-mail-changes'
import {
  NativeMailCache,
  nativeMailKeys,
  updateNativeMessage,
} from '../apps/desktop/src/renderer/src/native-mail-cache'
import type {
  NativeBody,
  NativeList,
  NativeMessage,
} from '../apps/desktop/src/renderer/src/jmap-native'

const accountId = 'test-account'
const inbox = nativeMailKeys.list('gmail', accountId, 'inbox', 0, 30, '')
const one: NativeMessage = {
  id: 'one',
  threadId: 'thread-one',
  subject: 'One',
  hasAttachment: false,
  keywords: { $seen: false },
}
const two: NativeMessage = { ...one, id: 'two', threadId: 'thread-two', subject: 'Two' }
const page: NativeList = { position: 0, total: 2, emails: [one, two] }
const caches: NativeMailCache[] = []
function cache() {
  const saved = new NativeMailCache({
    read: async () => undefined,
    write: async () => {},
    remove: async () => {},
  })
  caches.push(saved)
  saved.client.setQueryData(inbox, page)
  return saved
}
afterEach(async () => {
  for (const saved of caches.splice(0)) {
    await saved.flush()
    saved.client.clear()
  }
})

describe('optimistic native mail actions', () => {
  it('uses the canonical listed thread for a grouped reader action even after the representative changes', () => {
    const source = { ...one, threadId: one.id }
    const row = { ...one, threadId: 'gmail-thread:900', threadSize: 2 }
    const target = nativeMessageTarget(source, 'inbox', row)
    expect(target).toEqual({
      emailId: one.id,
      threadId: row.threadId,
      conversation: { threadId: row.threadId, folderId: 'inbox' },
    })
    const changes = new NativeMailChanges()
    changes.begin({ accountId, ...target, change: { archive: true, folderId: 'inbox' } })
    const newer = { ...row, id: 'new-representative' }
    expect(changes.isBusy(accountId, newer)).toBe(true)
    expect(changes.project(inbox, { ...page, emails: [newer, two] }).emails).toEqual([two])
  })

  it('publishes every selected row before the first bounded network worker confirms', async () => {
    const saved = cache()
    const messages = Array.from({ length: 8 }, (_, index) => ({
      ...one,
      id: `message-${index}`,
      threadId: `thread-${index}`,
    }))
    const selected = { ...page, total: messages.length, emails: messages }
    saved.client.setQueryData(inbox, selected)
    const pendingIds = saved.changes.beginBatch(
      messages.map((item) => ({
        accountId,
        emailId: item.id,
        threadId: item.threadId,
        change: { trash: true, folderId: 'inbox' },
      })),
    )
    const resolvers: (() => void)[] = []
    const responses = messages.map(() => new Promise<void>((resolve) => resolvers.push(resolve)))
    let dispatched = 0
    const sending = runMailBatch(messages, async (item) => {
      dispatched++
      const index = messages.indexOf(item)
      await responses[index]
      await updateNativeMessage(saved, accountId, item.id, { trash: true, folderId: 'inbox' })
      saved.changes.end(pendingIds[index]!)
    })
    await Promise.resolve()
    expect(dispatched).toBe(3)
    expect(saved.changes.project(inbox, selected).emails).toEqual([])
    expect(saved.changes.getSnapshot()).toHaveLength(8)
    resolvers.forEach((resolve) => resolve())
    expect((await sending).failed.size).toBe(0)
    expect(saved.client.getQueryData<NativeList>(inbox)?.emails).toEqual([])
  })

  it('admits separate messages from the same thread in one serialized batch without admitting duplicate targets', () => {
    const changes = new NativeMailChanges()
    const input = { accountId, emailId: one.id, threadId: one.threadId, change: { read: true } }
    const ids = changes.beginBatch([input, { ...input, emailId: 'other-member' }, input])
    expect(ids[0]).toBeDefined()
    expect(ids[1]).toBeDefined()
    expect(ids[2]).toBeUndefined()
    expect(changes.getSnapshot()).toHaveLength(2)
  })

  it('does not apply a single-message confirmation to a multi-message aggregate row', async () => {
    const saved = cache()
    const aggregate = { ...page, emails: [{ ...one, threadSize: 2 }, two] }
    saved.client.setQueryData(inbox, aggregate)
    saved.changes.begin({
      accountId,
      emailId: one.id,
      threadId: one.threadId,
      change: { read: true },
    })
    expect(saved.changes.project(inbox, aggregate)).toEqual(aggregate)
    await updateNativeMessage(saved, accountId, one.id, { archive: true, folderId: 'inbox' })
    expect(saved.client.getQueryData(inbox)).toEqual(aggregate)
    await updateNativeMessage(saved, accountId, one.id, { read: true })
    expect(saved.client.getQueryData(inbox)).toEqual(aggregate)
  })

  it('hides a deleted message immediately while keeping server data unchanged until confirmation', async () => {
    const saved = cache()
    const id = saved.changes.begin({
      accountId,
      emailId: one.id,
      threadId: one.threadId,
      change: { trash: true, folderId: 'inbox' },
    })!
    expect(saved.changes.project(inbox, saved.client.getQueryData(inbox))).toEqual({
      ...page,
      total: 1,
      emails: [two],
    })
    expect(saved.client.getQueryData(inbox)).toEqual(page)
    await updateNativeMessage(saved, accountId, one.id, { trash: true, folderId: 'inbox' })
    saved.changes.end(id)
    expect(saved.changes.project(inbox, saved.client.getQueryData(inbox))).toEqual({
      ...page,
      total: 1,
      emails: [two],
    })
  })

  it('keeps a pending deletion applied when a slow background refresh returns old mail', async () => {
    const saved = cache()
    saved.changes.begin({
      accountId,
      emailId: one.id,
      threadId: one.threadId,
      change: { trash: true, folderId: 'inbox' },
    })
    let resolve!: (page: NativeList) => void
    const refreshing = saved.client.fetchQuery({
      queryKey: inbox,
      staleTime: 0,
      queryFn: () =>
        new Promise<NativeList>((yes) => {
          resolve = yes
        }),
    })
    resolve({ ...page, emails: [{ ...one, subject: 'Updated on server' }, two] })
    await refreshing
    expect(
      saved.changes.project(inbox, saved.client.getQueryData<NativeList>(inbox))?.emails,
    ).toEqual([two])
  })

  it('rolls back only the failed action and retains another confirmed deletion and fresh server data', async () => {
    const saved = cache()
    const first = saved.changes.begin({
      accountId,
      emailId: one.id,
      threadId: one.threadId,
      change: { trash: true, folderId: 'inbox' },
    })!
    const second = saved.changes.begin({
      accountId,
      emailId: two.id,
      threadId: two.threadId,
      change: { archive: true, folderId: 'inbox' },
    })!
    expect(saved.changes.project(inbox, page).emails).toEqual([])
    saved.client.setQueryData(inbox, {
      ...page,
      emails: [{ ...one, subject: 'Fresh subject' }, two],
    })
    await updateNativeMessage(saved, accountId, two.id, { archive: true, folderId: 'inbox' })
    saved.changes.end(second)
    saved.changes.end(first)
    expect(
      saved.changes.project(inbox, saved.client.getQueryData<NativeList>(inbox))?.emails,
    ).toEqual([{ ...one, subject: 'Fresh subject' }])
  })

  it('updates read and star flags immediately in lists and the reader, and rolls flags back on failure', () => {
    const changes = new NativeMailChanges()
    const body: NativeBody = { ...one, textBody: 'Keep this readable' }
    const id = changes.begin({
      accountId,
      emailId: one.id,
      threadId: one.threadId,
      change: { starred: true },
    })!
    expect(changes.project(inbox, page).emails[0].keywords).toEqual({
      $seen: false,
      $flagged: true,
    })
    expect(changes.project(nativeMailKeys.message('gmail', accountId, one.id), body)).toEqual({
      ...body,
      keywords: { $seen: false, $flagged: true },
    })
    changes.end(id)
    changes.begin({ accountId, emailId: one.id, threadId: one.threadId, change: { read: true } })
    expect(changes.project(inbox, page).emails[0].keywords).toEqual({ $seen: true })
  })

  it('prevents duplicate actions on a conversation while allowing other rows and accounts', () => {
    const changes = new NativeMailChanges()
    const input = { accountId, emailId: one.id, threadId: one.threadId, change: { starred: true } }
    expect(changes.begin(input)).toBeDefined()
    expect(changes.begin(input)).toBeUndefined()
    expect(changes.begin({ ...input, emailId: 'other-copy' })).toBeUndefined()
    expect(changes.begin({ ...input, emailId: two.id, threadId: two.threadId })).toBeDefined()
    expect(changes.begin({ ...input, accountId: 'other-account' })).toBeDefined()
  })

  it('scopes grouped changes to their source folder and leaves other accounts and providers alone', () => {
    const changes = new NativeMailChanges()
    const newer = { ...one, id: 'newest-copy', threadSize: 2 }
    const grouped = { ...page, emails: [newer, two] }
    changes.begin({
      accountId,
      emailId: one.id,
      threadId: one.threadId,
      change: { trash: true, folderId: 'inbox' },
      conversation: { threadId: one.threadId, folderId: 'inbox' },
    })
    expect(changes.project(inbox, grouped).emails).toEqual([two])
    expect(
      changes.project(nativeMailKeys.list('gmail', accountId, 'sent', 0, 30, ''), grouped),
    ).toEqual(grouped)
    expect(
      changes.project(nativeMailKeys.list('gmail', 'other-account', 'inbox', 0, 30, ''), grouped),
    ).toEqual(grouped)
    expect(
      changes.project(nativeMailKeys.list('jmap', accountId, 'inbox', 0, 30, ''), grouped),
    ).toEqual(grouped)
  })

  it('does not save speculative deletion state across restarts', async () => {
    let snapshot: unknown
    const storage = {
      read: async () => snapshot,
      write: async (_id: string, value: unknown) => {
        snapshot = value
      },
      remove: async () => {},
    }
    const saved = new NativeMailCache(storage)
    caches.push(saved)
    saved.client.setQueryData(inbox, page)
    saved.changes.begin({
      accountId,
      emailId: one.id,
      threadId: one.threadId,
      change: { trash: true, folderId: 'inbox' },
    })
    await saved.flush()
    const restarted = new NativeMailCache(storage)
    caches.push(restarted)
    await restarted.restore('gmail', [accountId])
    expect(restarted.client.getQueryData(inbox)).toEqual(page)
    expect(restarted.changes.getSnapshot()).toEqual([])
  })
})
