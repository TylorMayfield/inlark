import type { NativeAddress, NativeMessage, SmartCategory } from '../contracts'
import {
  billNeedsYou,
  parcelNeedsYou,
  parcels,
  type Answers,
  type Parcel,
} from '../answers/answers'
import type { ParcelStatus } from '../answers/parcels'
import { markedImportant, smartSender, type SenderRule } from '../../smart-inbox'

/** Who the user writes to, from their recent sent mail. */
export type Correspondents = {
  addresses: string[]
  /** Each conversation the user wrote in, with when they last did. */
  threads: [threadId: string, sentAt: string | null][]
  /** The same people with their names, those written to most often first. */
  people: NativeAddress[]
}
export type ImportanceContext = {
  rules: ReadonlyMap<string, SenderRule>
  addresses: ReadonlySet<string>
  threads: ReadonlyMap<string, string | null>
  /** What emails say about codes, parcels and bills. */
  answers?: Answers
  now: number
}
/** Why a message is shown first. Each has an icon, with these words as its name. */
export type ImportanceReason =
  | 'Always important'
  | 'Starred'
  | 'Replied to you'
  | 'You replied'
  | 'Sign-in code'
  | 'Needs action'
  | 'Parcel'
  | 'Parcel problem'
  | 'Bill due'
  | 'You’ve emailed before'
  | 'Important in Gmail'
/** `parcel` holds the other emails about the same parcel, which share the row. */
export type ImportantMessage = {
  message: NativeMessage
  reason: ImportanceReason
  parcel?: SenderBundle
}
/** Mail from one service or newsletter, newest first. */
export type SenderBundle = {
  key: string
  name: string
  messages: NativeMessage[]
  unread: number
  /** For the emails about one parcel. */
  parcel?: Pick<Parcel, 'news' | 'at'>
}
export type ImportantInbox = {
  important: ImportantMessage[]
  other: NativeMessage[]
  updates: SenderBundle[]
  newsletters: SenderBundle[]
}

const received = (message: NativeMessage) => Date.parse(message.receivedAt ?? '') || 0
const hour = 3_600_000
const codeAge = hour
const actionAge = 14 * 24 * hour

const signInCode =
  /\b(?:verification|security|sign[- ]?in|log[- ]?in|one[- ]time|authentication|access|confirmation)\s+(?:code|passcode|pin)\b/i
const money = String.raw`(?:payments?|charge|card|invoice|renewal|billing|subscription|direct debit)`
const failure = String.raw`(?:failed|failure|declined|unsuccessful|past due|overdue|(?:couldn['’]t|could not|can['’]t|unable to) be (?:processed|charged))`
const paymentProblem = new RegExp(
  String.raw`\b${money}\b.{0,40}\b${failure}\b|\b${failure}\b.{0,20}\b${money}\b|\bupdate your (?:payment|billing|card)\b`,
  'i',
)
const expiry =
  /\b(?:domain|certificate|card|password|trial|plan|subscription|membership|licen[cs]e|token|key|account|hosting)\b.{0,40}\b(?:expires?|expiring|expired|will be (?:suspended|deleted|closed|cancelled|canceled))\b/i
const request =
  /\baction (?:required|needed)\b|\bfinal notice\b|\bverify your (?:email|account|identity)\b|\bconfirm your (?:email|account)\b|\breset your password\b|\bpassword reset\b|\bnew (?:sign[- ]?in|login)\b|\b(?:unusual|suspicious) (?:activity|sign[- ]?in|login)\b|\baccount (?:has been |is )?suspended\b/i

const replyOrTag = /^\s*(?:\[|(?:re|fwd?):)/i
/** Whether automated mail says that a payment failed. */
export const isPaymentProblem = ({ subject }: NativeMessage) =>
  !replyOrTag.test(subject ?? '') && paymentProblem.test(subject ?? '')

/**
 * Matches the usual wording of automated mail that needs a response. It reads subjects only, so it
 * can miss some or include others; the sender choice always overrides it.
 */
export function actionReason(
  message: NativeMessage,
  category: SmartCategory,
  now: number,
): ImportanceReason | undefined {
  const subject = message.subject ?? ''
  // "[owner/repo] Fix payment failed page" is about the words, not a payment.
  if (replyOrTag.test(subject)) return undefined
  const age = now - (received(message) || now)
  if (signInCode.test(subject)) return age <= codeAge ? 'Sign-in code' : undefined
  if (age > actionAge) return undefined
  // Marketing borrows "action required" and "expires", so newsletters need the clearer wording.
  if (
    paymentProblem.test(subject) ||
    (category !== 'newsletters' && (expiry.test(subject) || request.test(subject)))
  )
    return 'Needs action'
  return undefined
}

/** Services often send alerts through mailing lists, which would otherwise read as newsletters. */
const alertSender = /^(?:notifications?|alerts?)(?:[+@.-]|$)/i

export function messageCategory(message: NativeMessage, rule?: SenderRule): SmartCategory {
  if (rule?.category) return rule.category
  if (message.smartCategory === 'newsletters' && alertSender.test(smartSender(message)))
    return 'notifications'
  return message.smartCategory ?? 'people'
}

const parcelReason = (status: ParcelStatus): ImportanceReason =>
  status === 'delayed' || status === 'problem' ? 'Parcel problem' : 'Parcel'

/** Why a message comes first, or which group it belongs to. */
export function placeMessage(
  message: NativeMessage,
  context: ImportanceContext,
): { reason: ImportanceReason } | { category: SmartCategory } {
  const sender = smartSender(message)
  const rule = context.rules.get(sender)
  const category = messageCategory(message, rule)
  if (rule?.priority === true) return { reason: 'Always important' }
  if (rule?.priority === false) return { category }
  if (message.keywords?.$flagged) return { reason: 'Starred' }
  const wroteAt = context.threads.get(message.threadId)
  if (wroteAt !== undefined)
    return {
      reason:
        (Date.parse(wroteAt ?? '') || 0) < received(message) ? 'Replied to you' : 'You replied',
    }
  const answer = context.answers?.get(message.id)
  // The email holds a code even where its subject doesn't say so.
  if (answer?.kind === 'code') return { reason: 'Sign-in code' }
  const action = actionReason(message, category, context.now)
  if (action) return { reason: action }
  if (answer?.kind === 'bill' && billNeedsYou(answer, context.now)) return { reason: 'Bill due' }
  if (answer?.kind === 'parcel' && parcelNeedsYou(answer.status, received(message), context.now))
    return { reason: parcelReason(answer.status) }
  if (category === 'people' && context.addresses.has(sender))
    return { reason: 'You’ve emailed before' }
  if (markedImportant(message)) return { reason: 'Important in Gmail' }
  return { category }
}

const brands: Record<string, string> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  linkedin: 'LinkedIn',
  paypal: 'PayPal',
  youtube: 'YouTube',
}
/** `mail.github.com` and `github.com` are one service. */
function serviceDomain(address: string): string {
  const parts = (address.split('@')[1] ?? address).split('.')
  const country = parts.length > 2 && parts.at(-1)!.length === 2 && parts.at(-2)!.length <= 3
  return parts.slice(country ? -3 : -2).join('.')
}
function bundleName(messages: NativeMessage[], domain: string): string {
  const names = new Set(messages.map((message) => message.from?.[0]?.name?.trim() || ''))
  const only = names.size === 1 ? [...names][0] : ''
  if (only) return only
  const label = domain.split('.')[0]
  return brands[label] ?? (label ? label[0].toUpperCase() + label.slice(1) : 'Unknown sender')
}

const newestFirst = (a: NativeMessage, b: NativeMessage) => received(b) - received(a)
const isUnread = (message: NativeMessage) => !!message.keywords && !message.keywords.$seen

function bundles(
  messages: NativeMessage[],
  keyOf: (message: NativeMessage) => string,
): SenderBundle[] {
  const groups = new Map<string, NativeMessage[]>()
  for (const message of messages) {
    const key = keyOf(message)
    const group = groups.get(key)
    if (group) group.push(message)
    else groups.set(key, [message])
  }
  return [...groups]
    .map(([key, group]) => ({
      key,
      name: bundleName(group, serviceDomain(smartSender(group[0]))),
      messages: group.sort(newestFirst),
      unread: group.filter(isUnread).length,
    }))
    .sort((a, b) => newestFirst(a.messages[0], b.messages[0]))
}

/** Reasons about the person's own choices and conversations. Such mail keeps a row of its own. */
const personal: ReadonlySet<ImportanceReason> = new Set([
  'Always important',
  'Starred',
  'Replied to you',
  'You replied',
  'You’ve emailed before',
])
const carrier =
  /(?:^|\.)(?:ups|fedex|usps|dhl|royalmail|parcelforce|dpd|evri|hermes|gls|canadapost|auspost|ontrac|lasership|postnl|postnord|laposte|colissimo|inpost|yodel|purolator|narvar|aftership)\b/i

/** One row for each parcel, named after the shop rather than whoever carries it. */
function parcelBundle({ key, messages, news, at }: Parcel): SenderBundle {
  const shop = messages.filter((message) => !carrier.test(smartSender(message).split('@')[1] ?? ''))
  const named = shop.length ? shop.slice(-1) : messages
  return {
    key: `parcel-${key}`,
    name: bundleName(named, serviceDomain(smartSender(named[0]))),
    messages,
    unread: messages.filter(isUnread).length,
    parcel: { news, at },
  }
}

/** Every message lands in exactly one place. `held` mail keeps its place among the unread. */
export function importantInbox(
  messages: readonly NativeMessage[],
  context: ImportanceContext,
  held?: ReadonlySet<string>,
): ImportantInbox {
  const first = ({ message, parcel }: ImportantMessage) =>
    Number((parcel?.messages ?? [message]).some((item) => isUnread(item) || !!held?.has(item.id)))
  const important: ImportantMessage[] = []
  const groups: Record<SmartCategory, NativeMessage[]> = {
    people: [],
    notifications: [],
    newsletters: [],
  }
  const places = new Map(messages.map((message) => [message, placeMessage(message, context)]))
  const followed = context.answers
    ? parcels(
        messages.filter((message) => {
          const place = places.get(message)!
          return !('reason' in place && personal.has(place.reason))
        }),
        context.answers,
      )
    : []
  const shared: SenderBundle[] = []
  for (const parcel of followed) {
    const bundle = parcelBundle(parcel)
    const message = parcel.messages[0]
    for (const item of parcel.messages) places.delete(item)
    const quiet = parcel.messages.some(
      (item) => context.rules.get(smartSender(item))?.priority === false,
    )
    if (!quiet && parcelNeedsYou(parcel.news.status, parcel.at, context.now))
      important.push({ message, reason: parcelReason(parcel.news.status), parcel: bundle })
    else shared.push(bundle)
  }
  for (const [message, place] of places) {
    if ('reason' in place) important.push({ message, reason: place.reason })
    else groups[place.category].push(message)
  }
  return {
    important: important.sort((a, b) => first(b) - first(a) || newestFirst(a.message, b.message)),
    other: groups.people.sort(newestFirst),
    updates: [
      ...bundles(groups.notifications, (message) => serviceDomain(smartSender(message))),
      ...shared,
    ].sort((a, b) => newestFirst(a.messages[0], b.messages[0])),
    // Different newsletters share a sending service, so these keep their full address.
    newsletters: bundles(groups.newsletters, smartSender),
  }
}

/** How many recent conversations the view sorts. Gmail lists at most 100 in one request. */
export const importantWindow = 100
export const importantLimit = 8
export const bundleLimit = 5
/** Shown parts of the inbox: open bundles by key, and lists shown in full. */
export type OpenParts = ReadonlySet<string>
export const bundlePart = (section: string, key: string) => `${section}:${key}`

/** The messages with a row on screen, so selecting everything never reaches hidden mail.
 * Newsletters have a page of their own. */
export function visibleMessages(inbox: ImportantInbox, open: OpenParts): NativeMessage[] {
  const shown = (bundle: SenderBundle) =>
    bundle.messages.length === 1 || open.has(bundlePart('updates', bundle.key))
      ? bundle.messages
      : []
  return [
    ...inbox.important
      .slice(0, open.has('all:important') ? undefined : importantLimit)
      .flatMap(({ message, parcel }) => (parcel ? shown(parcel) : [message])),
    ...inbox.other,
    ...inbox.updates.slice(0, open.has('all:updates') ? undefined : bundleLimit).flatMap(shown),
  ]
}
