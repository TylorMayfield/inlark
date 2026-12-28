import { smartSender } from '../../smart-inbox'
import type { NativeAddress, NativeMessage } from '../contracts'

/** A saved group of linked conversations. Tracking shows one of these in the inbox. */
export type TrackedProject = {
  id: string
  name: string
  items: { threadKey: string; subject: string }[]
}
/** What a linked conversation last looked like, for when it is no longer in a loaded list. */
export type Snapshot = {
  subject?: string | null
  from?: NativeAddress | null
  receivedAt?: string | null
}
/** Kept on this device for each tracked project. */
export type TrackingRule = {
  /** Addresses, or whole domains, whose new mail joins by itself. */
  senders: string[]
  /** Conversations taken out by hand, although their sender is followed. */
  excluded: string[]
  /** Conversations moved to Trash. They come back only if they return to the inbox. */
  trashed: string[]
  seen: Record<string, Snapshot>
}
export type TrackingRules = Record<string, TrackingRule>
export const noRule: TrackingRule = { senders: [], excluded: [], trashed: [], seen: {} }

/**
 * `inbox` rows are ordinary mail. `elsewhere` rows were archived or are older than the inbox
 * window. `linked` rows are known only by their saved details and are found again when opened.
 */
export type TrackedRow = { message: NativeMessage; place: 'inbox' | 'elsewhere' | 'linked' }
export type TrackedTopic = {
  id: string
  name: string
  senders: string[]
  /** Newest first. */
  rows: TrackedRow[]
  unread: number
}

const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')
export function validTrackingRules(value: unknown): value is TrackingRules {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every(
      (rule: Partial<TrackingRule> | null) =>
        !!rule &&
        strings(rule.senders) &&
        strings(rule.excluded) &&
        strings(rule.trashed) &&
        typeof rule.seen === 'object' &&
        rule.seen !== null,
    )
  )
}

const threadPrefix = 'gmail-thread:'
export const threadIdOf = (threadKey: string) => threadPrefix + threadKey
export const threadKeyOf = (threadId: string) =>
  threadId.startsWith(threadPrefix) ? threadId.slice(threadPrefix.length) : undefined

export function follows(senders: readonly string[], address: string): boolean {
  if (!address) return false
  const domain = address.split('@')[1] ?? ''
  return senders.some((sender) =>
    sender.includes('@') ? sender === address : domain === sender || domain.endsWith('.' + sender),
  )
}

/** Reads what someone typed as an address or domain Gmail can search for. */
export function parseSender(text: string): string | undefined {
  const value = text.trim().toLowerCase().replace(/^@/, '')
  return value.length <= 254 &&
    /^(?:[\p{L}\p{N}][\p{L}\p{N}._+%-]*@)?[\p{L}\p{N}][\p{L}\p{N}-]*(?:\.[\p{L}\p{N}-]+)+$/u.test(
      value,
    )
    ? value
    : undefined
}

// Anyone can have an address here, so the domain says nothing about who is writing.
const personalMail =
  /^(?:gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|mac|aol|proton|protonmail|pm|gmx|fastmail|hey|zoho|mail|yandex|qq|163|126|comcast|verizon|att)$/
/** The organization's own domain, or nothing for personal mail services. */
export function organizationDomain(address: string): string | undefined {
  const parts = (address.split('@')[1] ?? '').split('.')
  const country = parts.length > 2 && parts.at(-1)!.length === 2 && parts.at(-2)!.length <= 3
  const domain = parts.slice(country ? -3 : -2)
  return domain.length > 1 && !personalMail.test(domain[0]) ? domain.join('.') : undefined
}

/** The choices for following one sender, with the suggested one first. */
export type FollowChoice = { address: string; domain?: string; suggested: string }
export function followChoices(
  messages: readonly NativeMessage[],
  ownAddresses: string | readonly string[] = [],
): FollowChoice[] {
  const own = [ownAddresses].flat().map((address) => address.trim().toLowerCase())
  const choices = new Map<string, FollowChoice>()
  for (const message of messages) {
    const address = parseSender(smartSender(message))
    if (!address?.includes('@') || own.includes(address) || choices.has(address)) continue
    const domain = organizationDomain(address)
    // A person writes for their organization. A service's address often sends for many others.
    const person = (message.smartCategory ?? 'people') === 'people'
    choices.set(address, { address, domain, suggested: domain && person ? domain : address })
  }
  return [...choices.values()]
}

/** The tracked project a message belongs to. A link made by hand wins over a followed sender. */
export function topicOf<Project extends TrackedProject>(
  message: Pick<NativeMessage, 'threadId' | 'from'>,
  projects: readonly Project[],
  rules: TrackingRules,
): Project | undefined {
  const tracked = projects.filter((project) => rules[project.id])
  const key = threadKeyOf(message.threadId)
  const sender = smartSender(message as NativeMessage)
  return (
    (key && tracked.find((project) => project.items.some((item) => item.threadKey === key))) ||
    tracked.find(
      ({ id }) =>
        follows(rules[id].senders, sender) && !rules[id].excluded.includes(message.threadId),
    )
  )
}

const received = (message: NativeMessage) => Date.parse(message.receivedAt ?? '') || 0
export const isUnread = (message: NativeMessage) => !!message.keywords && !message.keywords.$seen

/** Every tracked conversation once, under one topic, using its inbox copy where there is one. */
export function trackedTopics(
  projects: readonly TrackedProject[],
  rules: TrackingRules,
  inbox: readonly NativeMessage[],
  searched: readonly NativeMessage[],
): TrackedTopic[] {
  const rows = new Map<string, TrackedRow[]>()
  const placed = new Set<string>()
  const place = (message: NativeMessage, where: TrackedRow['place'], project?: TrackedProject) => {
    if (placed.has(message.threadId)) return
    const topic = project ?? topicOf(message, projects, rules)
    if (!topic) return
    if (where !== 'inbox' && rules[topic.id].trashed.includes(message.threadId)) return
    placed.add(message.threadId)
    const list = rows.get(topic.id)
    if (list) list.push({ message, place: where })
    else rows.set(topic.id, [{ message, place: where }])
  }
  for (const message of inbox) place(message, 'inbox')
  for (const message of searched) place(message, 'elsewhere')
  for (const project of projects) {
    const rule = rules[project.id]
    if (!rule) continue
    for (const item of project.items) {
      const threadId = threadIdOf(item.threadKey)
      const seen = rule.seen[threadId]
      place(
        {
          id: threadId,
          threadId,
          subject: seen?.subject ?? item.subject,
          from: seen?.from ? [seen.from] : null,
          receivedAt: seen?.receivedAt,
          hasAttachment: false,
        },
        'linked',
        project,
      )
    }
  }
  return projects
    .filter((project) => rules[project.id])
    .map((project) => {
      const own = (rows.get(project.id) ?? []).sort(
        (a, b) => received(b.message) - received(a.message),
      )
      return {
        id: project.id,
        name: project.name,
        senders: rules[project.id].senders,
        rows: own,
        unread: own.filter(({ message }) => isUnread(message)).length,
      }
    })
    .sort(
      (a, b) =>
        Number(b.unread > 0) - Number(a.unread > 0) ||
        (b.rows[0] ? received(b.rows[0].message) : 0) -
          (a.rows[0] ? received(a.rows[0].message) : 0) ||
        a.name.localeCompare(b.name),
    )
}

const searchBytes = 380
/** Gmail searches for recent mail from followed senders, wherever it was filed. */
export function senderSearches(senders: readonly string[]): string[] {
  const groups: string[][] = []
  const query = (terms: string[]) => `from:(${terms.join(' OR ')}) newer_than:90d`
  for (const sender of [...senders].sort()) {
    const last = groups.at(-1)
    if (last && new TextEncoder().encode(query([...last, sender])).length <= searchBytes)
      last.push(sender)
    else groups.push([sender])
  }
  return groups.map(query)
}

/** Keeps the details of linked conversations up to date. Returns the same rules if none moved. */
export function rememberSeen(
  rules: TrackingRules,
  projects: readonly TrackedProject[],
  messages: readonly NativeMessage[],
  inbox: readonly NativeMessage[],
): TrackingRules {
  const byThread = new Map<string, NativeMessage>()
  for (const message of messages) {
    const current = byThread.get(message.threadId)
    if (!current || received(message) > received(current)) byThread.set(message.threadId, message)
  }
  const inInbox = new Set(inbox.map((message) => message.threadId))
  let next = rules
  for (const project of projects) {
    const rule = rules[project.id]
    if (!rule) continue
    let seen = rule.seen
    for (const { threadKey } of project.items) {
      const threadId = threadIdOf(threadKey)
      const message = byThread.get(threadId)
      if (!message) continue
      const known = rule.seen[threadId]
      if (known && (Date.parse(known.receivedAt ?? '') || 0) >= received(message)) continue
      seen = { ...seen, [threadId]: snapshot(message) }
    }
    const trashed = rule.trashed.filter((threadId) => !inInbox.has(threadId))
    if (seen !== rule.seen || trashed.length !== rule.trashed.length)
      next = { ...next, [project.id]: { ...rule, seen, trashed } }
  }
  return next
}

export const snapshot = (message: NativeMessage): Snapshot => ({
  subject: message.subject,
  from: message.from?.[0] ?? null,
  receivedAt: message.receivedAt,
})

export const topicPart = (id: string) => `tracked:${id}`
export const topicLimit = 6
/** The rows an open topic shows, so moving with the keyboard matches what is on screen. */
export function visibleTopicRows(
  topics: readonly TrackedTopic[],
  open: ReadonlySet<string>,
): TrackedRow[] {
  return topics.flatMap((topic) =>
    open.has(topicPart(topic.id))
      ? topic.rows.slice(0, open.has('all:' + topicPart(topic.id)) ? undefined : topicLimit)
      : [],
  )
}
