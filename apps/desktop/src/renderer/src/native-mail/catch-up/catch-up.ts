import { smartSender } from '../../smart-inbox'
import type { NativeMessage } from '../contracts'
import type { SenderBundle } from '../inbox/importance'

const received = (message: NativeMessage) => Date.parse(message.receivedAt ?? '') || 0
const newestFirst = (a: NativeMessage, b: NativeMessage) => received(b) - received(a)
const isUnread = (message: NativeMessage) => !!message.keywords && !message.keywords.$seen
const isKept = (message: NativeMessage) => !!message.keywords?.$flagged

/** Enough mail to say someone never opens a sender, rather than hasn't got to it yet. */
export const neverOpenedMinimum = 5
export const historyLimit = 30
const mostSenders = 15

/** What recent mail from a sender says. `null` when some of it was opened, or there is too little. */
export type SenderHistory = { total: number } | null
/** Settled histories by address. A sender that is missing is still being checked. */
export type SenderHistories = ReadonlyMap<string, SenderHistory>
export type UnopenedSender = {
  key: string
  name: string
  total: number
  messages: NativeMessage[]
}

/** Senders worth looking up: opening any of what is here already answers the question. */
export function sendersToCheck(newsletters: readonly SenderBundle[]): string[] {
  return newsletters
    .filter(({ messages }) => messages.every(isUnread))
    .map(({ key, messages }) => ({ key, count: messages.length }))
    .filter(({ key }) => /^[^\s"(){}@]+@[^\s"(){}@]+$/.test(key) && key.length <= 254)
    .sort((a, b) => b.count - a.count)
    .slice(0, mostSenders)
    .map(({ key }) => key)
}

export const historySearch = (sender: string) => `from:(${sender})`

export function senderHistory(sender: string, found: readonly NativeMessage[]): SenderHistory {
  const own = found.filter((message) => smartSender(message) === sender)
  return own.length >= neverOpenedMinimum &&
    own.every((message) => isUnread(message) && !isKept(message))
    ? { total: own.length }
    : null
}

/** The order issues are read in. It is set once, so nothing moves under the reader. */
export type CatchUpOrder = { unread: string[]; read: string[]; names: Record<string, string> }

export function catchUpOrder(
  newsletters: readonly SenderBundle[],
  checking: readonly string[],
  histories: SenderHistories,
): CatchUpOrder {
  const messages = newsletters.flatMap((bundle) => bundle.messages).sort(newestFirst)
  // Senders still being checked may leave the list, so they start below the ones that will stay.
  const unsure = (message: NativeMessage) =>
    checking.includes(smartSender(message)) && !histories.has(smartSender(message))
  const unread = messages.filter(isUnread)
  return {
    unread: [
      ...unread.filter((message) => !unsure(message)),
      ...unread.filter((message) => unsure(message)),
    ].map(({ id }) => id),
    read: messages.filter((message) => !isUnread(message)).map(({ id }) => id),
    names: Object.fromEntries(newsletters.map(({ key, name }) => [key, name])),
  }
}

export type CatchUpView = {
  /** New issues to go through. */
  issues: NativeMessage[]
  /** Opened before today, and still in the inbox. */
  read: NativeMessage[]
  unopened: UnopenedSender[]
  kept: number
  /** What archiving takes so far, and once everything has been seen. */
  soFar: NativeMessage[]
  all: NativeMessage[]
}

/** Lays the page out from the mail as it is now. Mail that has left the inbox is gone from it. */
export function catchUpView(
  order: CatchUpOrder,
  mail: ReadonlyMap<string, NativeMessage>,
  histories: SenderHistories,
  seen: ReadonlySet<string>,
): CatchUpView {
  const present = (ids: string[]) =>
    ids.flatMap((id) => {
      const message = mail.get(id)
      return message ? [message] : []
    })
  const unread = present(order.unread)
  const read = present(order.read)
  // A sender the reader has already reached stays where it is.
  const reached = new Set(
    [
      ...unread.filter((message) => seen.has(message.id) || isKept(message) || !isUnread(message)),
      ...read,
    ].map(smartSender),
  )
  const unopened = new Map<string, UnopenedSender>()
  const issues: NativeMessage[] = []
  for (const message of unread) {
    const key = smartSender(message)
    const history = histories.get(key)
    if (!history || reached.has(key)) {
      issues.push(message)
      continue
    }
    const sender = unopened.get(key)
    if (sender) sender.messages.push(message)
    else
      unopened.set(key, {
        key,
        name: order.names[key] || key,
        total: history.total,
        messages: [message],
      })
  }
  const everything = [...unread, ...read]
  return {
    issues,
    read,
    unopened: [...unopened.values()],
    kept: everything.filter(isKept).length,
    soFar: issues.filter((message) => seen.has(message.id) && !isKept(message)),
    all: everything.filter((message) => !isKept(message)),
  }
}

/** Everything down to where the reader is now. */
export function passed(issues: readonly NativeMessage[], at: string | null): string[] {
  const position = at === null ? issues.length : issues.findIndex(({ id }) => id === at) + 1
  return issues.slice(0, position).map(({ id }) => id)
}

const openingLength = 340
const openingEnough = 100
const boilerplate =
  /^(?:(?:view|read|open|see) (?:this |it |the |our )*(?:(?:e-?mail|message|post|issue|newsletter|online|web version)\b.{0,30}|(?:in|on) (?:your |a |the )?(?:web )?(?:browser|web|app)\b.{0,20})|(?:trouble|problems?|having trouble) (?:viewing|reading)\b.*|web version|forwarded this\b.*|was this (?:e-?mail )?forwarded\b.*|sign up here\.?|subscribe(?: here| now)?\.?|unsubscribe\b.*|sponsored by\b.*|advertisement|read time\b.*)$/i

/** How an issue starts, without the links and notices newsletters put above their first line. */
export function openingText(text: string, subject?: string | null): string {
  const title = subject?.trim().toLowerCase()
  const lines = text
    .slice(0, 20_000)
    // Invisible padding that senders use to control inbox previews.
    .replace(
      /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u2060-\u2064\ufeff]/g,
      '',
    )
    .split(/\n+/)
    .map((line) =>
      line
        .replace(/[<([]?\s*https?:\/\/[^\s>)\]]+\s*[>)\]]?/gi, ' ')
        .replace(/\[(?:image|cid)[^\]]*\]/gi, ' ')
        .replace(/[*_=~-]{3,}/g, ' ')
        .replace(/^[\s#>*|•·]+|[\s|•·*]+$/g, '')
        .replace(/\s+/g, ' '),
    )
    .filter((line) => /[\p{L}\p{N}]/u.test(line))
  const kept = lines.filter((line) => !boilerplate.test(line) && line.toLowerCase() !== title)
  // Short lines at the top are mastheads, dates and menus. The first sentence is what to show.
  const start = kept.findIndex((line) => line.length >= 60 || /[.!?…]["”’)]?$/.test(line))
  // The first paragraph is usually enough. A very short one gets the next as well.
  let opening = ''
  for (const line of kept.slice(Math.max(0, start))) {
    if (opening.length >= openingEnough) break
    opening = opening ? `${opening} ${line}` : line
  }
  if (opening.length <= openingLength) return opening
  const cut = opening.slice(0, openingLength)
  return (
    cut.slice(0, Math.max(cut.lastIndexOf(' '), openingLength / 2)).replace(/[\s,;:–-]+$/, '') + '…'
  )
}
