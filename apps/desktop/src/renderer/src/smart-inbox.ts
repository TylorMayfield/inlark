import type { NativeMessage, SmartCategory } from './native-mail/contracts'
export type { SmartCategory } from './native-mail/contracts'

export const smartCategories = ['people', 'notifications', 'newsletters'] as const
export type SmartMode = 'important' | 'classic' | 'unread'
export const smartModes: readonly SmartMode[] = ['important', 'classic', 'unread']
export type SmartGroup = 'priority' | 'starred' | SmartCategory | 'seen'
export type SenderRule = { category?: SmartCategory; priority?: boolean }

export function smartSender(message: NativeMessage) {
  return message.from?.[0]?.email.trim().toLowerCase() ?? ''
}

/** Gmail's own Important mark, except on list mail, where it is often about past clicks. */
export const markedImportant = (message: NativeMessage) =>
  !!message.isImportant && message.smartCategory !== 'newsletters'

/** The Unread view: new mail by kind, with what has been read folded into Seen. */
export function unreadGroups(
  messages: NativeMessage[],
  senderRules: ReadonlyMap<string, SenderRule> = new Map(),
  /** Read since the list was opened, so they stay where they were. */
  held?: ReadonlySet<string>,
) {
  const buckets = new Map<SmartGroup, NativeMessage[]>(
    (['priority', 'starred', ...smartCategories, 'seen'] as const).map((key) => [key, []]),
  )
  for (const message of messages) {
    const rule = senderRules.get(smartSender(message))
    const group =
      (rule?.priority ?? markedImportant(message))
        ? 'priority'
        : message.keywords?.$flagged === true
          ? 'starred'
          : message.keywords?.$seen === true && !held?.has(message.id)
            ? 'seen'
            : (rule?.category ?? message.smartCategory ?? 'people')
    buckets.get(group)?.push(message)
  }
  return [...buckets].filter(([, entries]) => entries.length)
}
