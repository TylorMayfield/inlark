import type {
  NativeGmailClient,
  NativeMessage,
  NativeSenderStore,
  KeptOut,
  SenderMail,
  UndoReceipt,
} from '../contracts'
import { accountOf } from '../combined-ids'

/** One sender's mail, in every account that gets it. */
export type FilledSender = {
  address: string
  name: string
  total: number
  unread: number
  latestAt: number
  mail: ({ accountId: string } & SenderMail)[]
}
export type ClearChoice = { unsubscribe: boolean; keepOut: boolean }
export type ClearResult = {
  archived: number
  /** Emails Gmail didn't confirm as archived. */
  left: number
  error?: string
  /** Nothing when it wasn't asked for, or no account has a list to leave. */
  unsubscribed?: 'sent' | 'unconfirmed'
  keptOut?: 'saved' | 'failed'
  receipts: { accountId: string; receipt: UndoReceipt }[]
  /** Accounts that didn't keep this sender out before. */
  added: string[]
}
/** Who is kept out of each account's inbox. */
export type KeptOutSenders = ReadonlyMap<string, readonly KeptOut[]>

export function groupSenders(
  accounts: readonly { accountId: string; senders: readonly SenderMail[] }[],
): FilledSender[] {
  const merged = new Map<string, FilledSender>()
  for (const { accountId, senders } of accounts)
    for (const sender of senders) {
      const known = merged.get(sender.address)
      const newest = !known || sender.latestAt > known.latestAt
      merged.set(sender.address, {
        address: sender.address,
        name: (newest && sender.name) || known?.name || sender.name || sender.address,
        total: (known?.total ?? 0) + sender.total,
        unread: (known?.unread ?? 0) + sender.unread,
        latestAt: Math.max(known?.latestAt ?? 0, sender.latestAt),
        mail: [...(known?.mail ?? []), { accountId, ...sender }],
      })
    }
  return [...merged.values()].sort((a, b) => b.total - a.total || b.latestAt - a.latestAt)
}

export const emails = (count: number) =>
  `${count.toLocaleString()} ${count === 1 ? 'email' : 'emails'}`

export const openedNote = ({ total, unread }: Pick<FilledSender, 'total' | 'unread'>) =>
  unread === total ? 'none opened' : unread ? `${unread.toLocaleString()} unread` : 'all opened'

export const unsubscribeHosts = ({ mail }: Pick<FilledSender, 'mail'>) => [
  ...new Set(mail.flatMap(({ emailId, host }) => (emailId && host ? [host] : []))),
]

/** Unsubscribing comes first: it reads an email that archiving takes out of the inbox. */
export async function clearOut(
  store: NativeSenderStore,
  gmail: Pick<NativeGmailClient, 'unsubscribe'>,
  sender: FilledSender,
  choice: ClearChoice,
): Promise<ClearResult> {
  const result: ClearResult = { archived: 0, left: 0, receipts: [], added: [] }
  for (const { accountId, emailId, host, total } of sender.mail) {
    if (choice.keepOut)
      try {
        const before = await store.keptOut(accountId)
        await store.keepOut(accountId, sender.address)
        if (!before.some((entry) => entry.sender === sender.address)) result.added.push(accountId)
        result.keptOut ??= 'saved'
      } catch {
        result.keptOut = 'failed'
      }
    if (choice.unsubscribe && emailId && host)
      try {
        await gmail.unsubscribe(accountId, emailId, host)
        result.unsubscribed ??= 'sent'
      } catch {
        result.unsubscribed = 'unconfirmed'
      }
    try {
      const { receipt, left } = await store.clear(accountId, sender.address)
      if (receipt) {
        result.archived += receipt.messageIds.length
        result.receipts.push({ accountId, receipt })
      }
      result.left += left
    } catch (cause) {
      result.left += total
      result.error =
        typeof cause === 'string' ? cause : 'Gmail didn’t confirm that this mail was archived.'
    }
  }
  return result
}

/** Puts the mail back and lets new mail in again. An unsubscribe request can't be taken back. */
export async function undoClear(
  store: NativeSenderStore,
  gmail: Pick<NativeGmailClient, 'undo'>,
  address: string,
  { receipts, added }: ClearResult,
) {
  // Let the sender in first, so nothing that is put back can be archived again.
  for (const accountId of added) await store.letIn(accountId, address)
  for (const { accountId, receipt } of receipts) await gmail.undo(accountId, receipt)
}

/** What happened, without claiming anything that wasn't confirmed. */
export function clearedText(name: string, result: ClearResult) {
  const { archived, left, unsubscribed, keptOut } = result
  if (left && !archived)
    return {
      state: 'error' as const,
      text: `Couldn’t archive the mail from ${name}.`,
      detail: [result.error, unsubscribed === 'sent' && 'The unsubscribe request was sent.']
        .filter(Boolean)
        .join(' '),
    }
  const problems = [
    left && `${emails(left)} couldn’t be archived`,
    unsubscribed === 'unconfirmed' && 'the unsubscribe wasn’t confirmed',
    keptOut === 'failed' && 'new mail can still arrive',
  ].filter(Boolean)
  return {
    state: 'success' as const,
    /** Whether everything asked for happened. */
    complete: !problems.length,
    text: `${archived ? `${emails(archived)} from ${name} archived` : `${name} cleared out`}${problems.length ? `, but ${problems.join(' and ')}` : ''}.`,
    detail: [
      unsubscribed === 'sent' && 'Unsubscribe request sent. It can take a few days to stop.',
      keptOut === 'saved' && 'New mail from them stays out of your inbox.',
    ]
      .filter(Boolean)
      .join(' '),
  }
}

/** Mail in the inbox that a kept-out sender sent since. Starred mail stays. */
export function arrivals(
  inbox: readonly NativeMessage[],
  keptOut: KeptOutSenders,
  accountId: string,
): { id: string; accountId: string }[] {
  const since = new Map(
    [...keptOut].flatMap(([account, entries]) =>
      entries.map((entry) => [`${account} ${entry.sender}`, entry.since] as const),
    ),
  )
  if (!since.size) return []
  return inbox.flatMap((message) => {
    const owner = accountOf(message.id) ?? accountId
    const address = message.from?.[0]?.email.trim().toLowerCase()
    const from = since.get(`${owner} ${address}`)
    return from !== undefined &&
      !message.keywords?.$flagged &&
      Date.parse(message.receivedAt ?? '') >= from * 1000
      ? [{ id: message.id, accountId: owner }]
      : []
  })
}
