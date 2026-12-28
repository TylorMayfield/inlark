import type { NativeAddress, NativeMessage, SmartCategory } from '../contracts'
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
  now: number
}
/** These two are shown as icons rather than in words. */
export const gmailImportant = 'Important in Gmail'
export const emailedBefore = 'You’ve emailed before'
/** Why a message is shown first. `urgent` ones ask for something to be done. */
export type ImportanceReason = { label: string; urgent?: boolean }
export type ImportantMessage = { message: NativeMessage; reason: ImportanceReason }
/** Mail from one service or newsletter, newest first. */
export type SenderBundle = { key: string; name: string; messages: NativeMessage[]; unread: number }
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
  if (/^\s*(?:\[|(?:re|fwd?):)/i.test(subject)) return undefined
  const age = now - (received(message) || now)
  if (signInCode.test(subject))
    return age <= codeAge ? { label: 'Sign-in code', urgent: true } : undefined
  if (age > actionAge) return undefined
  // Marketing borrows "action required" and "expires", so newsletters need the clearer wording.
  if (
    paymentProblem.test(subject) ||
    (category !== 'newsletters' && (expiry.test(subject) || request.test(subject)))
  )
    return { label: 'Needs action', urgent: true }
  return undefined
}

/** Services often send alerts through mailing lists, which would otherwise read as newsletters. */
const alertSender = /^(?:notifications?|alerts?)(?:[+@.-]|$)/i

function messageCategory(message: NativeMessage, rule?: SenderRule): SmartCategory {
  if (rule?.category) return rule.category
  if (message.smartCategory === 'newsletters' && alertSender.test(smartSender(message)))
    return 'notifications'
  return message.smartCategory ?? 'people'
}

/** Why a message comes first, or which group it belongs to. */
export function placeMessage(
  message: NativeMessage,
  context: ImportanceContext,
): { reason: ImportanceReason } | { category: SmartCategory } {
  const sender = smartSender(message)
  const rule = context.rules.get(sender)
  const category = messageCategory(message, rule)
  if (rule?.priority === true) return { reason: { label: 'Always important' } }
  if (rule?.priority === false) return { category }
  if (message.keywords?.$flagged) return { reason: { label: 'Starred' } }
  const wroteAt = context.threads.get(message.threadId)
  if (wroteAt !== undefined)
    return {
      reason: {
        label:
          (Date.parse(wroteAt ?? '') || 0) < received(message) ? 'Replied to you' : 'You replied',
      },
    }
  const action = actionReason(message, category, context.now)
  if (action) return { reason: action }
  if (category === 'people' && context.addresses.has(sender))
    return { reason: { label: emailedBefore } }
  if (markedImportant(message)) return { reason: { label: gmailImportant } }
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

/** Every message lands in exactly one place. `held` mail keeps its place among the unread. */
export function importantInbox(
  messages: readonly NativeMessage[],
  context: ImportanceContext,
  held?: ReadonlySet<string>,
): ImportantInbox {
  const first = (message: NativeMessage) => Number(isUnread(message) || !!held?.has(message.id))
  const important: ImportantMessage[] = []
  const groups: Record<SmartCategory, NativeMessage[]> = {
    people: [],
    notifications: [],
    newsletters: [],
  }
  for (const message of messages) {
    const place = placeMessage(message, context)
    if ('reason' in place) important.push({ message, reason: place.reason })
    else groups[place.category].push(message)
  }
  return {
    important: important.sort(
      (a, b) => first(b.message) - first(a.message) || newestFirst(a.message, b.message),
    ),
    other: groups.people.sort(newestFirst),
    updates: bundles(groups.notifications, (message) => serviceDomain(smartSender(message))),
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
  return [
    ...inbox.important
      .slice(0, open.has('all:important') ? undefined : importantLimit)
      .map(({ message }) => message),
    ...inbox.other,
    ...inbox.updates
      .slice(0, open.has('all:updates') ? undefined : bundleLimit)
      .flatMap((bundle) =>
        bundle.messages.length === 1 || open.has(bundlePart('updates', bundle.key))
          ? bundle.messages
          : [],
      ),
  ]
}
