import type { NativeBody, NativeMessage } from '../contracts'
import { mayHaveBill, readBill, type BillAnswer } from './bills'
import { dayLabel, dayOf, daysBetween, type Day } from './dates'
import { mayHaveParcel, readParcel, type ParcelAnswer, type ParcelStatus } from './parcels'
import { isRecentSignInCode, mayHaveSignInCode, signInCode } from './sign-in-code'

export type CodeAnswer = { kind: 'code'; code: string }
/** What an email is about, so its row can say it. */
export type Answer = CodeAnswer | ParcelAnswer | BillAnswer
export type Answers = ReadonlyMap<string, Answer>

const received = (message: NativeMessage) => Date.parse(message.receivedAt ?? '') || 0
const receivedDay = (message: NativeMessage) => dayOf(new Date(received(message)))
const hour = 3_600_000

/** Whether an email is worth reading for an answer, judged by its subject. */
export const mayHaveAnswer = (message: NativeMessage) =>
  !message.sent &&
  !!received(message) &&
  (mayHaveSignInCode(message) || mayHaveParcel(message) || mayHaveBill(message))

export function readAnswer(message: NativeBody): Answer | undefined {
  if (!mayHaveAnswer(message)) return undefined
  const code = signInCode(message)
  if (code) return { kind: 'code', code }
  const day = receivedDay(message)
  return readParcel(message, day) ?? readBill(message, day)
}

/** The part of the sender's address that stays the same across its mail. */
const senderDomain = (message: NativeMessage) => {
  const parts = (message.from?.[0]?.email.trim().toLowerCase().split('@')[1] ?? '').split('.')
  const country = parts.length > 2 && parts.at(-1)!.length === 2 && parts.at(-2)!.length <= 3
  return parts.slice(country ? -3 : -2).join('.')
}

/**
 * Answers in the light of the other mail: a payment settles its bill, and a reminder takes the
 * place of the bill before it. Old codes are left out, because they no longer work.
 */
export function currentAnswers(
  messages: readonly NativeMessage[],
  saved: Answers,
  now: number,
): Map<string, Answer> {
  const result = new Map<string, Answer>()
  const bills: { message: NativeMessage; bill: BillAnswer; sender: string }[] = []
  for (const message of messages) {
    const answer = saved.get(message.id)
    if (!answer || (answer.kind === 'code' && !isRecentSignInCode(message, now))) continue
    result.set(message.id, answer)
    if (answer.kind === 'bill') bills.push({ message, bill: answer, sender: senderDomain(message) })
  }
  for (const { message, bill, sender } of bills) {
    if (bill.state === 'paid') continue
    const later = bills.filter(
      (other) =>
        other.sender === sender &&
        other.bill.value === bill.value &&
        received(other.message) > received(message),
    )
    if (later.some((other) => other.bill.state === 'paid'))
      result.set(message.id, { ...bill, state: 'paid' })
    else if (later.some((other) => other.bill.due === bill.due)) result.delete(message.id)
  }
  return result
}

/** Several emails about one parcel, newest first, with its latest news. */
export type Parcel = { key: string; messages: NativeMessage[]; news: ParcelAnswer; at: number }

const rank: Record<ParcelStatus, number> = {
  ordered: 0,
  shipped: 1,
  delayed: 2,
  problem: 2,
  out: 3,
  ready: 4,
  delivered: 4,
}
/** The shop's own notice can arrive after the carrier's, so it never takes a parcel back a step. */
function latestNews(entries: { message: NativeMessage; parcel: ParcelAnswer }[]) {
  const newest = entries[0]!
  const ahead = entries.find(
    ({ message, parcel }) =>
      rank[parcel.status] > rank[newest.parcel.status] &&
      received(newest.message) - received(message) < 48 * hour,
  )
  const current = ['ordered', 'shipped'].includes(newest.parcel.status) ? (ahead ?? newest) : newest
  const expected =
    current.parcel.expected || !['ordered', 'shipped'].includes(current.parcel.status)
      ? current.parcel
      : entries.find(({ parcel }) => parcel.expected)?.parcel
  return {
    at: received(current.message),
    news: {
      ...current.parcel,
      ...(expected?.expected ? { expected: expected.expected, by: expected.by } : {}),
    },
  }
}

/** Puts the emails about each parcel together. An order alone is not a parcel yet. */
export function parcels(messages: readonly NativeMessage[], answers: Answers): Parcel[] {
  const entries = messages.flatMap((message) => {
    const parcel = answers.get(message.id)
    return parcel?.kind === 'parcel'
      ? [{ message, parcel, order: parcel.order && `${senderDomain(message)}:${parcel.order}` }]
      : []
  })
  // The shop knows both numbers and the carrier only its own, so the shop's mail joins them.
  const trackingOf = new Map<string, string>()
  for (const { parcel, order } of entries)
    if (order && parcel.tracking && !trackingOf.has(order)) trackingOf.set(order, parcel.tracking)
  const groups = new Map<string, typeof entries>()
  for (const entry of entries) {
    const key = entry.parcel.tracking ?? trackingOf.get(entry.order!) ?? entry.order!
    groups.set(key, [...(groups.get(key) ?? []), entry])
  }
  return [...groups].flatMap(([key, group]) => {
    group.sort((a, b) => received(b.message) - received(a.message))
    if (group.every(({ parcel }) => parcel.status === 'ordered')) return []
    return [{ key, messages: group.map(({ message }) => message), ...latestNews(group) }]
  })
}

/** News that calls for the person: at the door, waiting to be collected, or not coming as planned. */
export function parcelNeedsYou(status: ParcelStatus, at: number, now: number): boolean {
  if (status === 'out') return dayOf(new Date(at)) === dayOf(new Date(now))
  if (status === 'delivered') return now - at < 24 * hour
  if (status === 'ready') return now - at < 14 * 24 * hour
  return (status === 'delayed' || status === 'problem') && now - at < 7 * 24 * hour
}
/** A bill stays first until the day it is due has passed. */
export const billNeedsYou = (bill: BillAnswer, now: number) =>
  bill.state === 'due' && !!bill.due && daysBetween(dayOf(new Date(now)), bill.due) >= 0

/** An answer in a few words. `lead` is the part to read first. */
export type AnswerLine = { lead?: string; text: string; soon?: boolean }

export function describeAnswer(
  answer: ParcelAnswer | BillAnswer,
  at: number,
  now: number,
): AnswerLine | undefined {
  const today = dayOf(new Date(now))
  const label = (day: Day) => dayLabel(day, today)
  if (answer.kind === 'bill') {
    const lead = answer.amount
    if (answer.state === 'paid') return { lead, text: 'paid' }
    if (!answer.due) return undefined
    const away = daysBetween(today, answer.due)
    if (answer.state === 'automatic') return { lead, text: `${on(label(answer.due))}, automatic` }
    return { lead, text: `${away < 0 ? 'was due' : 'due'} ${label(answer.due)}`, soon: away <= 3 }
  }
  const when = label(dayOf(new Date(at)))
  const coming = answer.expected && answer.expected >= today ? answer.expected : undefined
  const arrives = coming && `${answer.by ? 'by ' : ''}${label(coming)}`
  switch (answer.status) {
    case 'ordered':
      return undefined
    case 'shipped':
      return { text: arrives ? `Arrives ${arrives}` : 'On its way' }
    case 'out':
      return { text: `Out for delivery ${when}` }
    case 'ready':
      return { text: 'Ready to collect' }
    case 'delivered':
      return { text: `Delivered ${when}` }
    case 'delayed':
      return { text: arrives ? `Delayed, arrives ${arrives}` : 'Delayed' }
    case 'problem':
      return { text: 'Delivery problem' }
  }
}
const on = (day: string) => (/^(?:today|tomorrow|yesterday)$/.test(day) ? day : `on ${day}`)
