import type { NativeAddress, NativeMessage } from '../contracts'
import { smartSender } from '../../smart-inbox'
import type { ImportanceContext } from '../inbox/importance'

/** Real people, or everything that matches. */
export type SearchScope = 'people' | 'everything'

const maxQueryBytes = 400
// Gmail drops the obvious bulk mail, so its largest senders don't use up the window we read.
const withoutBulk =
  '-category:promotions -category:social -from:(noreply OR no-reply OR donotreply OR notifications)'

/** The same search with Gmail leaving out most automated mail. `fromPerson` sorts out the rest. */
export function peopleSearchQuery(query: string): string {
  const narrowed = `(${query}) ${withoutBulk}`
  // Too long to narrow, so the rows are only filtered here.
  return new TextEncoder().encode(narrowed).length > maxQueryBytes ? query : narrowed
}

/** Shared mailboxes that shops and services write from without marking the mail as automated. */
const roleAddress =
  /^(?:orders?|receipts?|invoices?|billing|newsletters?|news|updates?|marketing|promo(?:tion)?s?|offers?|deals?|alerts?|notify|no-?reply|do-?not-?reply|auto-?confirm|shipment-?tracking|account-?update|mailer-daemon|postmaster)(?:[+._-]|@)/i

/** Whether a message is part of a conversation with someone, rather than sent by a service. */
export function fromPerson(
  message: NativeMessage,
  context: Pick<ImportanceContext, 'rules' | 'addresses' | 'threads'>,
  own: string | readonly string[] = [],
): boolean {
  const sender = smartSender(message)
  if ([own].flat().some((address) => sender === address.trim().toLowerCase())) return true
  if (context.threads.has(message.threadId) || context.addresses.has(sender)) return true
  const chosen = context.rules.get(sender)?.category
  if (chosen) return chosen === 'people'
  return (message.smartCategory ?? 'people') === 'people' && !roleAddress.test(sender)
}

/** Senders the user marked as people, whose mail counts even when it looks automated. */
export const chosenPeople = (rules: ImportanceContext['rules']): string[] =>
  [...rules]
    .flatMap(([sender, { category }]) => (category === 'people' ? [sender] : []))
    .slice(0, 500)

/** People whose name or address starts a word with what was typed, best known first. */
export function matchingPeople<T extends NativeAddress>(
  people: readonly T[],
  text: string,
  limit = 5,
): T[] {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return people.slice(0, limit)
  const found: T[] = []
  for (const person of people) {
    const parts = `${person.name ?? ''} ${person.email}`.toLowerCase().split(/[\s@._-]+/)
    if (!words.every((word) => parts.some((part) => part.startsWith(word)))) {
      if (!person.email.toLowerCase().startsWith(words.join(' '))) continue
    }
    found.push(person)
    if (found.length === limit) break
  }
  return found
}

/** The plain words of a search, without Gmail's operators, for marking them in results. */
export function searchWords(text: string): string[] {
  const words = text
    .replace(/(?:^|\s)-\S+/g, ' ')
    .replace(/\b[a-z_]+:(?:"[^"]*"|\([^)]*\)|\S+)/gi, ' ')
    .match(/"[^"]+"|[^\s"(){}]+/g)
  return [
    ...new Set(
      (words ?? [])
        .map((word) => word.replaceAll('"', '').trim().toLowerCase())
        .filter((word) => word.length > 1 && word !== 'or' && word !== 'and'),
    ),
  ]
}

/** Text split around the words, so every other piece from the second is a match. */
export function splitMatches(text: string, words: readonly string[]): string[] {
  if (!words.length) return [text]
  const pattern = [...words]
    .sort((a, b) => b.length - a.length)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|')
  return text.split(new RegExp(`((?<![\\p{L}\\p{N}])(?:${pattern}))`, 'giu'))
}

/** The part of a message around the first word found, or nothing when none is in it. */
export function matchExcerpt(text: string, words: readonly string[], lead = 28): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const [before, match] = splitMatches(flat, words)
  if (match === undefined) return ''
  let start = Math.max(0, before.length - lead)
  if (start > 0) {
    const space = flat.indexOf(' ', start)
    if (space >= 0 && space < before.length) start = space + 1
  }
  return (start > 0 ? '…' : '') + flat.slice(start, start + 240)
}

/** Search results by when they arrived, with years for older mail. */
export function searchGroups(
  messages: readonly NativeMessage[],
  now = new Date(),
): [string, NativeMessage[]][] {
  const day = (offset: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset).valueOf()
  const groups = new Map<string, NativeMessage[]>()
  for (const message of messages) {
    const date = new Date(message.receivedAt ?? NaN)
    const time = date.valueOf()
    const heading = Number.isNaN(time)
      ? 'Date unavailable'
      : time >= day(0)
        ? 'Today'
        : time >= day(6)
          ? 'Past week'
          : date.getFullYear() === now.getFullYear()
            ? 'Earlier this year'
            : String(date.getFullYear())
    const group = groups.get(heading)
    if (group) group.push(message)
    else groups.set(heading, [message])
  }
  return [...groups]
}
