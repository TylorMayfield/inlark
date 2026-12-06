import type { NativeMailProvider, NativeSession } from '../contracts'

export function mergeMailSession(
  current: NativeSession | null,
  incoming: NativeSession,
  provider: NativeMailProvider,
): NativeSession {
  const accounts = new Map(current?.accounts.map((account) => [account.id, account]))
  for (const account of incoming.accounts) accounts.set(account.id, { ...account, provider })
  return {
    accounts: [...accounts.values()],
    primaryAccountId: current?.primaryAccountId || incoming.primaryAccountId,
  }
}

export function removeMailAccount(session: NativeSession, accountId: string): NativeSession | null {
  const accounts = session.accounts.filter((account) => account.id !== accountId)
  if (!accounts.length) return null
  return {
    accounts,
    primaryAccountId: accounts.some((account) => account.id === session.primaryAccountId)
      ? session.primaryAccountId
      : accounts[0]!.id,
  }
}
