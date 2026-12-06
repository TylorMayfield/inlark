import {
  conversationFromMessages,
  type Account,
  type AppEvent,
  type Mailbox,
  type MailQuery,
  type Message,
  type QueryPage,
} from '../packages/core/src'
import { describe, expect, it, vi } from 'vitest'
import {
  MailMutationService,
  type MutationProvider,
} from '../apps/desktop/src/main/mail-mutation-service'

const account: Account = {
  id: 'a',
  remoteId: 'remote',
  connectionId: 'connection',
  name: 'Mail',
  email: 'me@example.org',
  color: '#fff',
  status: 'connected',
}

function fixture(count = 125) {
  let revision = 0
  const messages = Array.from({ length: count }, (_, id): Message => ({
    id: String(id),
    threadId: String(id),
    accountId: account.id,
    subject: 'Message ' + id,
    from: [],
    to: [],
    cc: [],
    bcc: [],
    replyTo: [],
    receivedAt: '2026-09-23T10:00:00Z',
    preview: '',
    keywords: {},
    mailboxIds: { inbox: true },
    size: 1,
    hasAttachment: false,
  }))
  const box: Mailbox = {
    id: 'inbox',
    accountId: account.id,
    role: 'inbox',
    parentId: null,
    name: 'Inbox',
    totalEmails: count,
    unreadEmails: count,
    rights: {
      mayReadItems: true,
      mayAddItems: true,
      mayRemoveItems: true,
      maySetSeen: true,
      maySetKeywords: true,
      mayCreateChild: true,
      mayRename: true,
      mayDelete: true,
    },
  }
  const provider = {
    capabilities: { exclusiveMailboxes: true },
    mailboxes: vi.fn(async () => [box]),
    conversationMetadata: vi.fn(async (_account: Account, ids: string[]) =>
      messages.filter((message) => ids.includes(message.threadId)),
    ),
    messages: vi.fn(async (_account: Account, ids: string[]) =>
      messages.filter((message) => ids.includes(message.id)),
    ),
    getStateToken: () => String(revision),
    update: vi.fn<MutationProvider['update']>(async (_account, changes, _destroy, expected) => {
      if (expected !== String(revision)) return { updated: [], failures: ['stateMismatch'] }
      for (const [id, change] of Object.entries(changes)) {
        const message = messages.find((message) => message.id === id)!
        Object.assign(message.keywords, change.keywords)
        Object.assign(message.mailboxIds, change.mailboxes)
      }
      revision++
      return { updated: Object.keys(changes), failures: [] }
    }),
  } satisfies MutationProvider
  const query = vi.fn(
    async (_query: MailQuery, cursor?: Record<string, number>): Promise<QueryPage> => {
      const matching = messages.filter((message) => !message.keywords.$flagged)
      const start = cursor?.a ?? 0
      return {
        items: matching
          .slice(start, start + 50)
          .map((message) => conversationFromMessages(account.id, message.threadId, [message])),
        total: matching.length,
        failedAccounts: [],
        next: start + 50 < matching.length ? { a: start + 50 } : undefined,
      }
    },
  )
  const events: AppEvent[] = []
  const service = new MailMutationService({
    provider: () => ({ provider, account }),
    guard: (_id, task) => task(provider, account),
    query,
    changed: vi.fn(),
    emit: (event) => {
      events.push(event)
    },
  })
  return { service, provider, query, messages, events }
}

describe('mutation lifecycle through injected provider ports', () => {
  it('snapshots every matching page before changing membership and combines batch undo', async () => {
    const f = fixture()
    const result = await f.service.mutateAll({ view: 'inbox' }, 'star')
    expect(result).toMatchObject({ changed: 125, failures: [] })
    expect(f.messages.every((message) => message.keywords.$flagged)).toBe(true)
    expect(f.query).toHaveBeenCalledTimes(3)
    expect(f.events.at(-1)).toEqual({ type: 'progress', completed: 125, total: 125 })
    expect(await f.service.undo(result.undoId!)).toEqual({ changed: 125, failures: [] })
    expect(f.messages.some((message) => message.keywords.$flagged)).toBe(false)
    await expect(f.service.undo(result.undoId!)).rejects.toThrow('expired')
  })

  it('leaves all pages untouched when a later account has incomplete results', async () => {
    const f = fixture()
    const query = f.query.getMockImplementation()!
    f.query.mockImplementation(async (input, cursor) => ({
      ...(await query(input, cursor)),
      ...(cursor ? { incompleteAccounts: ['a'] } : {}),
    }))
    await expect(f.service.mutateAll({ view: 'inbox' }, 'star')).rejects.toThrow('still indexing')
    expect(f.provider.update).not.toHaveBeenCalled()
    expect(f.messages.some((message) => message.keywords.$flagged)).toBe(false)
  })

  it('retains later work after an account write fails, and skips undo after external edits', async () => {
    const f = fixture(1)
    f.provider.update.mockRejectedValueOnce(new Error('Disconnected'))
    const input = { targets: [{ accountId: 'a', threadId: '0' }], action: 'star' as const }
    const [failed, succeeded] = await Promise.all([
      f.service.mutate(input),
      f.service.mutate(input),
    ])
    expect(failed.changed).toBe(0)
    expect(succeeded).toMatchObject({ changed: 1, failures: [] })
    f.messages[0].keywords.$flagged = false
    const result = await f.service.undo(succeeded.undoId!)
    expect(result.changed).toBe(0)
    expect(result.failures[0]).toContain('changed since')
    expect(f.messages[0].keywords.$flagged).toBe(false)
  })
})
