import { habitOf } from './catalog'

export type EventState = 'done' | 'failed' | 'retrying' | 'noted'
/** What a screen reports. The native side cleans the words and adds the rest. */
export type Report = {
  what: string
  state: EventState
  at: number
  ms?: number
  reason?: string
  detail?: string
  account?: string
  routine?: boolean
}

const object = (value: unknown) =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : undefined

const counted = [
  ['emails', 'email'],
  ['tickets', 'ticket'],
  ['comments', 'comment'],
  ['tests', 'test'],
  ['cycles', 'cycle'],
] as const

/** A ticket's or test's number, such as SHOP-12 or SHOP-T12. */
const number = /^[A-Z][A-Z0-9_]{0,19}-[A-Z]?\d{1,9}$/

/** The few facts that are safe to keep. Everything else in a command stays out of the log. */
function detailOf(what: string, args?: Record<string, unknown>, result?: unknown) {
  if (what === 'gmail_set_read') return args?.read === false ? 'As unread' : 'As read'
  if (what === 'gmail_set_starred') return args?.starred === false ? 'Star removed' : 'Star added'
  const facts: string[] = []
  if (/^(jira|zephyr)_/.test(what))
    for (const value of Object.values(args ?? {}))
      if (typeof value === 'string' && number.test(value)) facts.push(value)
  const answer = object(result)
  for (const [list, one] of counted) {
    const items = answer?.[list]
    if (!Array.isArray(items)) continue
    facts.push(`${items.length} ${one}${items.length === 1 ? '' : 's'}`)
    break
  }
  return facts.join(', ') || undefined
}

function reasonOf(cause: unknown) {
  if (typeof cause === 'string') return cause
  const message = object(cause)?.message
  return typeof message === 'string' ? message : undefined
}

/** Some commands answer with a failure instead of throwing one. */
function refusal(result: unknown) {
  const { status, reason } = object(result) ?? {}
  return (status === 'rejected' || status === 'uncertain') && typeof reason === 'string'
    ? reason
    : undefined
}

/** What to write down about a finished command, or nothing when it isn't worth a line. */
export function describe(
  what: string,
  args: Record<string, unknown> | undefined,
  outcome: { result?: unknown; error?: unknown; failed?: boolean },
  from: number,
  to: number,
): Report | undefined {
  const refused = outcome.failed ? undefined : refusal(outcome.result)
  const failed = !!outcome.failed || refused !== undefined
  const habit = habitOf(what)
  if (!failed && habit === 'quiet') return undefined
  return {
    what,
    state: failed ? 'failed' : 'done',
    at: to,
    ms: Math.max(0, Math.round(to - from)),
    reason: failed ? (refused ?? reasonOf(outcome.error) ?? 'No reason was given.') : undefined,
    detail: detailOf(what, args, outcome.result),
    account: typeof args?.accountId === 'string' ? args.accountId : undefined,
    routine: habit === 'routine' || undefined,
  }
}

/** These only ever quote code. Others can quote what was being read, which may be mail. */
const codeOnly = new Set(['TypeError', 'ReferenceError', 'RangeError'])
const expected = new Set(['AbortError', 'CancelledError'])

/** A mistake in inlark itself. Failed commands throw plain text, and are in the log already. */
export function describeMistake(what: string, cause: unknown, at: number): Report | undefined {
  if (!(cause instanceof Error) || expected.has(cause.name)) return undefined
  const place = /([\w-]+?)(?:-[\w-]{8})?\.[jt]sx?(?:\?[^:]*)?:(\d+):(\d+)/.exec(cause.stack ?? '')
  return {
    what,
    state: 'failed',
    at,
    reason: codeOnly.has(cause.name)
      ? `${cause.name}: ${cause.message.replace(/['"“”‘’]/g, '')}`
      : cause.name,
    detail: place ? `${place[1]} ${place[2]}:${place[3]}` : undefined,
  }
}
