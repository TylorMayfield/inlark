import { createContext } from 'react'
import { makeCodexEmailContext, type CodexEmailContext } from './codex-email'
import type { NativeMailClient, NativeMailProvider } from './native-mail/contracts'
import { addresses, messageText } from './native-mail/formatting'

export type CodexMailPlan = { query: string | null; after: string | null; before: string | null }
export type CodexMailSource = { id: string; subject: string; from: string; receivedAt: string }
export type CodexMailboxContext = {
  account: string
  folder: string
  query: string
  today: string
  emails: { email: CodexEmailContext; receivedAt: string }[]
  matched: number | null
  unavailable: number
  truncated: boolean
}
export type CodexMailboxResult = { context: CodexMailboxContext; sources: CodexMailSource[] }
export type CodexMailboxScope = {
  account: string
  provider: NativeMailProvider
  isCurrent: () => boolean
  search: (plan: CodexMailPlan) => Promise<CodexMailboxResult>
  open: (id: string) => void
}

export const CodexMailboxBridge = createContext<{
  register: (scope: CodexMailboxScope) => () => void
} | null>(null)

export function codexLocalDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function localBoundary(date: string | null): number | undefined {
  if (!date) return undefined
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
    throw new Error('The assistant returned an invalid search date.')
  const [year, month, day] = date.split('-').map(Number)
  const value = new Date(year, month - 1, day)
  if (codexLocalDate(value) !== date)
    throw new Error('The assistant returned an invalid search date.')
  return value.getTime()
}

/** Only the active account's existing read operations are exposed to the command bar. */
export async function collectCodexMail(
  scope: {
    client: Pick<NativeMailClient, 'query' | 'message'>
    provider: NativeMailProvider
    accountId: string
    account: string
    mailboxId: string
    folder: string
    isCurrent: () => boolean
  },
  plan: CodexMailPlan,
): Promise<CodexMailboxResult> {
  const assertCurrent = () => {
    if (!scope.isCurrent())
      throw new Error('The active mail account changed. Ask again in this account.')
  }
  assertCurrent()
  if (
    typeof plan.query !== 'string' ||
    new TextEncoder().encode(plan.query).length > 400 ||
    /[\x00-\x1f\x7f]/.test(plan.query)
  )
    throw new Error('The assistant returned an invalid mail search. Try rephrasing your question.')
  const after = localBoundary(plan.after)
  const before = localBoundary(plan.before)
  if (after !== undefined && before !== undefined && after >= before)
    throw new Error('The assistant returned an invalid search date range.')
  // Gmail's epoch syntax uses the user's local midnight, including DST boundaries.
  const query =
    scope.provider === 'gmail'
      ? [
          plan.query,
          after === undefined ? '' : `after:${after / 1000}`,
          before === undefined ? '' : `before:${before / 1000}`,
        ]
          .filter(Boolean)
          .join(' ')
      : plan.query
  if (new TextEncoder().encode(query).length > 400)
    throw new Error('That mail search is too long. Try a shorter question.')
  // JMAP's current text-search adapter has no date filter; inspect a bounded page
  // locally and report incomplete coverage rather than claim there are no matches.
  const limit = scope.provider === 'gmail' ? 6 : 30
  const page = await scope.client.query(
    scope.accountId,
    scope.mailboxId,
    0,
    limit,
    query || undefined,
  )
  assertCurrent()
  const candidates = page.emails.filter((email) => {
    if (after === undefined && before === undefined) return true
    const received = Date.parse(email.receivedAt ?? '')
    return (
      Number.isFinite(received) &&
      (after === undefined || received >= after) &&
      (before === undefined || received < before)
    )
  })
  const emails: CodexMailboxContext['emails'] = []
  const sources: CodexMailSource[] = []
  let unavailable = 0
  // Sequential reads avoid opening a burst of IMAP connections for one question.
  for (const candidate of candidates.slice(0, 5)) {
    assertCurrent()
    try {
      const email = await scope.client.message(scope.accountId, candidate.id)
      assertCurrent()
      const context = makeCodexEmailContext(
        email.subject ?? '',
        addresses(email.from),
        messageText(email),
      )
      emails.push({ email: context, receivedAt: email.receivedAt ?? '' })
      sources.push({
        id: candidate.id,
        subject: context.subject,
        from: context.from,
        receivedAt: email.receivedAt ?? '',
      })
    } catch {
      assertCurrent()
      unavailable++
    }
  }
  return {
    context: {
      account: scope.account,
      folder: scope.folder,
      query: query || '(recent mail)',
      today: codexLocalDate(),
      emails,
      matched:
        scope.provider === 'gmail' || (after === undefined && before === undefined)
          ? (page.total ?? null)
          : null,
      unavailable,
      truncated:
        candidates.length > 5 ||
        candidates.some((email) => (email.threadSize ?? 1) > 1) ||
        (page.total === undefined || page.total === null
          ? page.emails.length >= limit
          : page.total > page.emails.length) ||
        emails.some((email) => email.email.truncated),
    },
    sources,
  }
}
