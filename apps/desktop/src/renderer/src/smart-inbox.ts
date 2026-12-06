import type { NativeMessage, SmartCategory } from './native-mail/contracts'
export type { SmartCategory } from './native-mail/contracts'

export const smartCategories = ['people', 'notifications', 'newsletters'] as const
export type SmartMode = 'classic' | 'focused' | 'unread'
export type SmartGroup = 'priority' | 'starred' | SmartCategory | 'seen'
export type SenderRule = { category?: SmartCategory; priority?: boolean }

export function smartSender(message: NativeMessage) {
  return message.from?.[0]?.email.trim().toLowerCase() ?? ''
}

export function smartGroups(
  messages: NativeMessage[],
  mode: Exclude<SmartMode, 'classic'>,
  senderRules: ReadonlyMap<string, SenderRule> = new Map(),
) {
  const buckets = new Map<SmartGroup, NativeMessage[]>(
    (['priority', 'starred', ...smartCategories, 'seen'] as const).map((key) => [key, []]),
  )
  for (const message of messages) {
    const rule = senderRules.get(smartSender(message))
    const group =
      (rule?.priority ?? message.isImportant)
        ? 'priority'
        : message.keywords?.$flagged === true
          ? 'starred'
          : mode === 'unread' && message.keywords?.$seen === true
            ? 'seen'
            : (rule?.category ?? message.smartCategory ?? 'people')
    buckets.get(group)?.push(message)
  }
  return [...buckets].filter(([, entries]) => entries.length)
}
