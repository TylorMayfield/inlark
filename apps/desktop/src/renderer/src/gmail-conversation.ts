import type { NativeMessage } from './jmap-native'

function timestamp(message: NativeMessage): number {
  const parsed = Date.parse(message.receivedAt ?? '')
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed
}

/** Native Gmail decides membership; the renderer only orders and presents it. */
export function conversationTimeline(messages: NativeMessage[], anchor?: NativeMessage) {
  if (!anchor) return { before: [], after: [], anchorSent: false }
  const unique = new Map(messages.map((message) => [message.id, message]))
  const anchorSent = unique.get(anchor.id)?.sent ?? false
  if (!unique.has(anchor.id)) unique.set(anchor.id, anchor)
  const ordered = [...unique.values()].sort((a, b) => {
    const aTime = timestamp(a)
    const bTime = timestamp(b)
    return aTime === bTime ? 0 : aTime - bTime
  })
  const index = ordered.findIndex((message) => message.id === anchor.id)
  return { before: ordered.slice(0, index), after: ordered.slice(index + 1), anchorSent }
}
