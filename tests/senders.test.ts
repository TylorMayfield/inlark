import { describe, expect, it, vi } from 'vitest'
import {
  arrivals,
  clearedText,
  clearOut,
  groupSenders,
  openedNote,
  undoClear,
} from '../apps/desktop/src/renderer/src/native-mail/senders/senders'
import { withAccount } from '../apps/desktop/src/renderer/src/native-mail/combined-ids'
import type {
  KeptOut,
  NativeMessage,
  NativeSenderStore,
  SenderMail,
} from '../apps/desktop/src/renderer/src/native-mail/contracts'

const mail = (address: string, total: number, more: Partial<SenderMail> = {}): SenderMail => ({
  address,
  total,
  unread: total,
  latestAt: 100,
  ...more,
})
const deals = 'deals@shop.example'
const offer = { emailId: 'inbox-1-9', host: 'lists.shop.example' }
const receipt = (...messageIds: string[]) => ({ trashed: false, folder: 'INBOX', messageIds })

function setup(saved: KeptOut[] = []) {
  const steps: string[] = []
  const log =
    <T>(name: string, value: T) =>
    async (...args: unknown[]) => {
      steps.push([name, ...args.slice(0, 2)].join(' '))
      return value
    }
  const store = {
    scan: vi.fn(),
    clear: vi.fn(log('clear', { receipt: receipt('1', '2'), left: 0 })),
    keptOut: vi.fn(async () => saved),
    keepOut: vi.fn(log('keepOut', [] as KeptOut[])),
    letIn: vi.fn(log('letIn', [] as KeptOut[])),
    tick: vi.fn(),
  } satisfies NativeSenderStore
  const gmail = {
    unsubscribe: vi.fn(log('unsubscribe', undefined)),
    undo: vi.fn(log('undo', undefined)),
  }
  return { steps, store, gmail }
}
const both = { unsubscribe: true, keepOut: true }

describe('senders that fill the inbox', () => {
  it('counts a sender once across accounts, most mail first', () => {
    const [first, second] = groupSenders([
      {
        accountId: 'one',
        senders: [mail(deals, 5, { name: 'Old', unread: 0 }), mail('b@x.io', 6)],
      },
      { accountId: 'two', senders: [mail(deals, 4, { name: 'Deals', latestAt: 200 })] },
    ])
    expect(first).toMatchObject({ address: deals, name: 'Deals', total: 9, unread: 4 })
    expect(first.mail.map(({ accountId }) => accountId)).toEqual(['one', 'two'])
    expect(second.name).toBe('b@x.io')
    expect(openedNote(first)).toBe('4 unread')
    expect(openedNote(second)).toBe('none opened')
  })

  it('unsubscribes before archiving, in each account, and undoes both accounts', async () => {
    const { steps, store, gmail } = setup()
    const [sender] = groupSenders([
      { accountId: 'one', senders: [mail(deals, 2, offer)] },
      { accountId: 'two', senders: [mail(deals, 2)] },
    ])
    const result = await clearOut(store, gmail, sender, both)
    expect(steps).toEqual([
      `keepOut one ${deals}`,
      'unsubscribe one inbox-1-9',
      `clear one ${deals}`,
      `keepOut two ${deals}`,
      `clear two ${deals}`,
    ])
    expect(result).toMatchObject({ archived: 4, left: 0, unsubscribed: 'sent', keptOut: 'saved' })
    steps.length = 0
    await undoClear(store, gmail, deals, result)
    expect(steps.map((step) => step.split(' ').slice(0, 2).join(' '))).toEqual([
      'letIn one',
      'letIn two',
      'undo one',
      'undo two',
    ])
  })

  it('does only what was chosen, and leaves an earlier choice alone on undo', async () => {
    const [sender] = groupSenders([{ accountId: 'one', senders: [mail(deals, 2, offer)] }])
    const quiet = setup()
    await clearOut(quiet.store, quiet.gmail, sender, { unsubscribe: false, keepOut: false })
    expect(quiet.steps).toEqual([`clear one ${deals}`])
    const before = setup([{ sender: deals, since: 1 }])
    const result = await clearOut(before.store, before.gmail, sender, both)
    expect(result.added).toEqual([])
  })

  it('still archives when unsubscribing fails, and says so', async () => {
    const { store, gmail } = setup()
    gmail.unsubscribe.mockRejectedValueOnce('No answer')
    const [sender] = groupSenders([{ accountId: 'one', senders: [mail(deals, 2, offer)] }])
    const result = await clearOut(store, gmail, sender, both)
    const said = clearedText('Deals', result)
    expect(said.state).toBe('success')
    expect(said.text).toBe('2 emails from Deals archived, but the unsubscribe wasn’t confirmed.')
    expect(said.detail).not.toContain('request sent')
  })

  it('reports mail that could not be archived', async () => {
    const { store, gmail } = setup()
    store.clear.mockRejectedValueOnce('Gmail couldn’t be reached. Nothing was archived.')
    const [sender] = groupSenders([{ accountId: 'one', senders: [mail(deals, 7, offer)] }])
    const said = clearedText('Deals', await clearOut(store, gmail, sender, both))
    expect(said).toMatchObject({ state: 'error', text: 'Couldn’t archive the mail from Deals.' })
    expect(said.detail).toContain('The unsubscribe request was sent.')
  })

  it('spots only new, unstarred mail in the account that keeps the sender out', () => {
    const at = (id: string, day: number, keywords = {}): NativeMessage => ({
      id,
      threadId: id,
      from: [{ email: 'Deals@shop.example' }],
      receivedAt: `2026-12-${day}T00:00:00Z`,
      keywords,
      hasAttachment: false,
    })
    const since = Date.parse('2026-12-15T00:00:00Z') / 1000
    const keptOut = new Map([['one', [{ sender: deals, since }]]])
    const inbox = [
      at(withAccount('one', 'new'), 16),
      at(withAccount('one', 'old'), 14),
      at(withAccount('one', 'starred'), 16, { $flagged: true }),
      at(withAccount('two', 'other'), 16),
    ]
    expect(arrivals(inbox, keptOut, 'gmail:all')).toEqual([
      { id: withAccount('one', 'new'), accountId: 'one' },
    ])
    expect(arrivals([at('plain', 16)], keptOut, 'one')).toHaveLength(1)
  })
})
