import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { combineMailAccounts } from '../apps/desktop/src/renderer/src/native-mail/accounts/combined-accounts'
import {
  accountLetters,
  accountOf,
  combinedAccountId as all,
  mailboxSession,
  withAccount,
} from '../apps/desktop/src/renderer/src/native-mail/combined-ids'
import { carryPreferences } from '../apps/desktop/src/renderer/src/native-mail/accounts/combined-preferences'
import type {
  NativeFolder,
  NativeMessage,
  NativeSession,
} from '../apps/desktop/src/renderer/src/native-mail/contracts'
import { blankGmailDraft } from '../apps/desktop/src/renderer/src/native-mail/model'
import { createNativeMailServices } from '../apps/desktop/src/renderer/src/native-mail/services'
import { NativeMailCache, nativeMailKeys } from '../apps/desktop/src/renderer/src/native-mail-cache'

const home = 'gmail:home@example.com'
const work = 'gmail:work@example.org'
const session: NativeSession = {
  primaryAccountId: home,
  accounts: [
    { id: home, name: 'home@example.com', provider: 'gmail', isReadOnly: false },
    { id: work, name: 'work@example.org', provider: 'gmail', isReadOnly: false },
  ],
}
const folder = (id: string, role: string | null, unreadEmails = 1): NativeFolder => ({
  id,
  name: id,
  role,
  parentId: null,
  sortOrder: 0,
  totalEmails: 5,
  unreadEmails,
})
const mail = (id: string, hour: number) =>
  ({
    id,
    threadId: `gmail:thread:${id}`,
    subject: id,
    receivedAt: new Date(Date.UTC(2026, 0, 1, hour)).toISOString(),
  }) as NativeMessage

type Call = [command: string, args: Record<string, unknown>]
let calls: Call[]
let answer: (command: string, args: Record<string, unknown>) => unknown
let cache: NativeMailCache
const inboxes: Record<string, NativeMessage[]> = {
  [home]: [mail('1', 9), mail('2', 5)],
  [work]: [mail('1', 7), mail('3', 1)],
}

function standard(command: string, args: Record<string, unknown>): unknown {
  const accountId = args.accountId as string
  if (command === 'gmail_mailboxes')
    return {
      state: '',
      mailboxes: [
        folder(accountId === home ? 'INBOX' : 'Posteingang', 'inbox'),
        folder('Receipts', null),
        ...(accountId === work ? [folder('Clients', null)] : []),
      ],
    }
  if (command === 'gmail_email_query')
    return { position: 0, total: inboxes[accountId].length, emails: inboxes[accountId] }
  return []
}
function combined() {
  const invoke = vi.fn(async (command: string, args: Record<string, unknown> = {}) => {
    calls.push([command, args])
    return answer(command, args)
  }) as never
  const services = createNativeMailServices(invoke)
  const projects = {
    list: async (accountId: string) => answer('projects_list', { accountId }) as never,
    edit: async (accountId: string, edit: unknown) =>
      (calls.push(['projects_edit', { accountId, edit }]), { projects: [] }) as never,
    link: async (accountId: string, projectId: string, emailId: string) =>
      (calls.push(['projects_link', { accountId, projectId, emailId }]), { projects: [] }) as never,
    open: async (_: string, __: string, threadKey: string) => threadKey,
  }
  return combineMailAccounts({ ...services, projects, cleanup: invoke }, session.accounts, cache)
}
const sent = (command: string) => calls.filter(([name]) => name === command).map(([, args]) => args)

beforeEach(() => {
  calls = []
  answer = standard
  cache = new NativeMailCache({
    read: async () => undefined,
    write: async () => {},
    remove: async () => {},
  })
  const saved = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
    removeItem: (key: string) => void saved.delete(key),
  })
})
afterEach(async () => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  await cache.flush()
  cache.client.clear()
})

describe('several Gmail accounts as one mailbox', () => {
  it('is only used for two or more Gmail accounts', () => {
    const one = { ...session, accounts: session.accounts.slice(0, 1) }
    expect(mailboxSession(one)).toBe(one)
    const jmap = { id: 'j', name: 'me@self.test', provider: 'jmap' as const, isReadOnly: false }
    const both = mailboxSession({ ...session, accounts: [...session.accounts, jmap] })
    expect(both.accounts.map(({ id }) => id)).toEqual([all, 'j'])
    expect(both.primaryAccountId).toBe(all)
  })

  it('tells accounts apart by a letter, or by number when no letter would', () => {
    expect(accountLetters([{ name: 'home@a.test' }, { name: 'work@b.test' }])).toEqual(['H', 'W'])
    expect(accountLetters([{ name: 'sam@a.test' }, { name: 'sam@b.test' }])).toEqual(['A', 'B'])
    expect(accountLetters([{ name: 'sam@a.test' }, { name: 'sue@a.test' }])).toEqual(['1', '2'])
  })

  it('finds a linked conversation in its own account', async () => {
    answer = (command, args) =>
      command === 'gmail_conversation_find' ? `mail-${String(args.threadKey)}` : undefined
    const { gmail } = combined()
    expect(await gmail.findConversation(work, '17')).toBe(withAccount(work, 'mail-17'))
    expect(sent('gmail_conversation_find')).toEqual([{ accountId: work, threadKey: '17' }])
    await expect(gmail.findConversation('gmail-gone', '17')).rejects.toThrow('isn’t connected')
  })

  it('merges folders by what they are, and mail by when it came', async () => {
    const { gmail } = combined()
    const { mailboxes } = await gmail.mailboxes(all)
    expect(mailboxes.map(({ id, unreadEmails }) => [id, unreadEmails])).toEqual([
      ['role:inbox', 2],
      ['label:Receipts', 2],
      ['label:Clients', 1],
    ])
    const list = await gmail.query(all, 'role:inbox', 0, 3)
    expect(list.emails.map(({ id }) => id)).toEqual([
      withAccount(home, '1'),
      withAccount(work, '1'),
      withAccount(home, '2'),
    ])
    expect(list.total).toBe(4)
    expect(new Set(sent('gmail_email_query').map(({ mailboxId }) => mailboxId))).toEqual(
      new Set(['INBOX', 'Posteingang']),
    )
  })

  it('archives, trashes and undoes in the account the email is in', async () => {
    answer = (command) => ({ trashed: command !== 'gmail_archive', folder: 'x', messageIds: ['m'] })
    const { gmail } = combined()
    const receipt = await gmail.archive(all, withAccount(work, '1'), true)
    await gmail.undo(all, receipt!)
    await gmail.trash(all, withAccount(home, '1'), true)
    const changes = calls.filter(([, args]) => args.accountId)
    expect(changes.map(([, args]) => args.accountId)).toEqual([work, work, home])
    expect(changes[0][1].emailId).toBe('1')
    expect(changes[1][1].receipt).not.toHaveProperty('accountId')
  })

  it('refuses an email whose account is not connected instead of guessing', async () => {
    const { gmail } = combined()
    await expect(gmail.trash(all, '1')).rejects.toThrow('isn’t connected')
    await expect(gmail.trash(all, withAccount('gmail:gone@a.test', '1'))).rejects.toThrow()
    expect(calls).toEqual([])
  })

  it('sends only from the account the address belongs to', async () => {
    answer = (command) =>
      command === 'gmail_identities' ? [{ id: 'default', email: 'x@example.com' }] : {}
    const { gmail } = combined()
    const identities = await gmail.identities(all)
    expect(identities.map(({ accountId }) => accountId)).toEqual([home, work])
    await gmail.send(work, identities[1].id, [], 's', 't')
    expect(sent('gmail_send')).toMatchObject([{ accountId: work, identityId: 'default' }])
    await expect(gmail.send(home, identities[1].id, [], 's', 't')).rejects.toThrow(
      'another account',
    )
    expect(sent('gmail_send')).toHaveLength(1)
  })

  it('keeps showing one account when the other fails, with its last saved mail', async () => {
    const { gmail } = combined()
    const first = await gmail.recent!(all, 'role:inbox', 50)
    cache.client.setQueryData(nativeMailKeys.list('gmail', all, 'role:inbox', 0, 50, ''), first)
    answer = (command, args) => {
      if (args.accountId === work) throw 'offline'
      return standard(command, args)
    }
    const list = await gmail.recent!(all, 'role:inbox', 50)
    expect(list.failed).toEqual([work])
    expect(list.emails.map(({ id }) => accountOf(id))).toEqual([home, work, home, work])
    answer = () => {
      throw 'offline'
    }
    await expect(gmail.recent!(all, 'role:inbox', 50)).rejects.toBe('offline')
  })

  it('does not wait long for a slow account, and shows its mail once it comes', async () => {
    const { gmail } = combined()
    await gmail.mailboxes(all)
    vi.useFakeTimers()
    let arrive = (_: unknown) => {}
    answer = (command, args) =>
      args.accountId === work && command === 'gmail_email_query'
        ? new Promise((resolve) => (arrive = resolve))
        : standard(command, args)
    const refreshed = vi.spyOn(cache.client, 'invalidateQueries')
    const pending = gmail.recent!(all, 'role:inbox', 50)
    await vi.advanceTimersByTimeAsync(4_000)
    const list = await pending
    expect(list).toMatchObject({ missing: [work] })
    expect(list.failed).toBeUndefined()
    expect(list.emails).toHaveLength(2)
    arrive({ position: 0, total: 2, emails: inboxes[work] })
    await vi.advanceTimersByTimeAsync(0)
    expect(refreshed).toHaveBeenCalled()
    const asked = sent('gmail_email_query').filter(({ accountId }) => accountId === work).length
    expect((await gmail.recent!(all, 'role:inbox', 50)).emails).toHaveLength(4)
    expect(sent('gmail_email_query').filter(({ accountId }) => accountId === work)).toHaveLength(
      asked,
    )
  })

  it('saves a reply’s draft in its own account, under the id that account knows', async () => {
    const { drafts } = combined()
    await drafts.save(work, '1a', { ...blankGmailDraft(), replySourceId: withAccount(work, '1') })
    expect(sent('gmail_draft_save')).toMatchObject([
      { accountId: work, draftId: '1a', draft: { replySourceId: '1' } },
    ])
    answer = () => ({ ...blankGmailDraft(), replySourceId: '1' })
    expect((await drafts.load(work, '1a'))?.replySourceId).toBe(withAccount(work, '1'))
    await expect(drafts.load(all, '1a')).rejects.toThrow()
    answer = () => [{ id: '1a', draft: { ...blankGmailDraft(), replySourceId: '1' } }]
    expect(await drafts.list(work)).toMatchObject([
      { id: '1a', draft: { replySourceId: withAccount(work, '1') } },
    ])
  })

  it('schedules and clears up only in the named account', async () => {
    const { schedule, cleanup } = combined()
    await schedule.cancel(all, withAccount(work, 'entry'))
    expect(sent('gmail_schedule_cancel')).toEqual([{ accountId: work, id: 'entry' }])
    await cleanup!('gmail_cleanup_add', { accountId: all, account: home, sender: 'a@b.test' })
    expect(sent('gmail_cleanup_add')).toEqual([{ accountId: home, sender: 'a@b.test' }])
    await expect(cleanup!('gmail_cleanup_add', { accountId: all, sender: 'x' })).rejects.toThrow()
    expect(sent('gmail_cleanup_add')).toHaveLength(1)
  })

  it('links mail to a project that so far only the other account has', async () => {
    answer = (_, { accountId }) => ({
      projects: accountId === home ? [{ id: 'p', name: 'Move', items: [] }] : [],
    })
    await combined().projects!.link(all, 'p', withAccount(work, '1'), 'Boxes')
    expect(calls).toEqual([
      ['projects_edit', { accountId: work, edit: { kind: 'create', id: 'p', name: 'Move' } }],
      ['projects_link', { accountId: work, projectId: 'p', emailId: '1' }],
    ])
  })
})

describe('what was decided before the accounts were combined', () => {
  const key = (scope: string, name: string) => `inlark.repository-view.v1:${scope}:${name}`
  const read = (scope: string, name: string) =>
    JSON.parse(localStorage.getItem(key(scope, name)) ?? 'null')

  it('is carried over, and back when one account is left', async () => {
    const { senderRulesPreference } =
      await import('../apps/desktop/src/renderer/src/native-mail/inbox/useImportantInbox')
    const { catchUpPreference } =
      await import('../apps/desktop/src/renderer/src/native-mail/catch-up/CatchUp')
    localStorage.setItem(key(home, senderRulesPreference), '{"a@b.test":{"priority":true}}')
    localStorage.setItem(key(work, senderRulesPreference), '{"c@d.test":{"priority":false}}')
    localStorage.setItem(key(work, catchUpPreference), '["7"]')
    carryPreferences(session)
    expect(read(all, senderRulesPreference)).toEqual({
      'a@b.test': { priority: true },
      'c@d.test': { priority: false },
    })
    expect(read(all, catchUpPreference)).toEqual([withAccount(work, '7')])
    carryPreferences({ primaryAccountId: work, accounts: [session.accounts[1]] })
    expect(read(work, catchUpPreference)).toEqual(['7'])
    expect(Object.keys(read(work, senderRulesPreference)).sort()).toEqual(['a@b.test', 'c@d.test'])
    expect(read(all, senderRulesPreference)).toBeNull()
  })
})
