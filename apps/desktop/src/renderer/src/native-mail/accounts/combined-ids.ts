import type { NativeAccount, NativeSession } from '../contracts'

/** Stands for every Gmail account at once, wherever one account's id would go. */
export const combinedAccountId = 'gmail:all'

// At the end, so a conversation id keeps the prefix that other features read.
const separator = '~'
export const withAccount = (accountId: string, id: string) => id + separator + accountId

/** An id from the combined mailbox, taken apart. Ids from a single account have no account. */
export function splitId(id: string): { accountId?: string; id: string } {
  const at = id.lastIndexOf(separator)
  return at < 0 ? { id } : { accountId: id.slice(at + 1), id: id.slice(0, at) }
}
export const accountOf = (id: string) => splitId(id).accountId

export const gmailAccounts = (session: NativeSession) =>
  session.accounts.filter((account) => account.provider === 'gmail')

/** The mailboxes to choose between. Several Gmail accounts are one mailbox, always all open. */
export function mailboxSession(session: NativeSession): NativeSession {
  const members = gmailAccounts(session)
  if (members.length < 2) return session
  const combined: NativeAccount = {
    id: combinedAccountId,
    name: 'All Gmail',
    provider: 'gmail',
    isReadOnly: members.every((account) => account.isReadOnly),
  }
  return {
    accounts: [combined, ...session.accounts.filter((account) => !members.includes(account))],
    primaryAccountId: members.some(({ id }) => id === session.primaryAccountId)
      ? combined.id
      : session.primaryAccountId,
  }
}

/** One letter for each account, from whichever part of the addresses tells them apart. */
export function accountLetters(accounts: readonly Pick<NativeAccount, 'name'>[]): string[] {
  const parts = accounts.map(({ name }) => name.trim().split('@'))
  for (const part of [0, 1]) {
    const letters = parts.map((address) => (address[part]?.[0] ?? '').toUpperCase())
    if (letters.every(Boolean) && new Set(letters).size === letters.length) return letters
  }
  return accounts.map((_, index) => String(index + 1))
}
