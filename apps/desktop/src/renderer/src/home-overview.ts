import type { NativeMessage } from './jmap-native'

export type HomeMessage = NativeMessage & { accountName?: string }
export type HomeHighlight = { message: HomeMessage; reason: string }

const day = 86_400_000
const timestamp = (message: HomeMessage) => {
  const value = Date.parse(message.receivedAt ?? '')
  return Number.isFinite(value) ? value : 0
}

/** A small, explainable overview of the loaded inbox, without guessing intent from email text. */
export function homeOverview(messages: HomeMessage[], now: number) {
  const recent = [
    ...new Map(messages.filter((message) => !message.sent).map((m) => [m.id, m])).values(),
  ].sort((a, b) => timestamp(b) - timestamp(a))
  const unread = recent.filter((message) => !message.keywords?.$seen)
  const marked = recent.filter((message) => message.isImportant || message.keywords?.$flagged)
  const score = (message: HomeMessage) =>
    (message.keywords?.$flagged ? 8 : 0) +
    (message.isImportant ? 4 : 0) +
    (!message.keywords?.$seen ? 2 : 0)
  const highlights: HomeHighlight[] = recent
    .filter(
      (message) =>
        message.isImportant ||
        message.keywords?.$flagged ||
        (!message.keywords?.$seen &&
          (!message.smartCategory || message.smartCategory === 'people')),
    )
    .sort((a, b) => score(b) - score(a) || timestamp(b) - timestamp(a))
    .slice(0, 5)
    .map((message) => ({
      message,
      reason: message.keywords?.$flagged
        ? 'Starred by you'
        : message.isImportant
          ? 'Marked important'
          : message.smartCategory === 'people'
            ? 'Unread · People'
            : 'Unread',
    }))
  const olderUnread = unread
    .filter((message) => timestamp(message) > 0 && now - timestamp(message) >= 3 * day)
    .sort((a, b) => timestamp(a) - timestamp(b))[0]
  const newsletters = unread.filter((message) => message.smartCategory === 'newsletters')
  const attachments = recent.filter((message) => message.hasAttachment)
  return { recent, unread, marked, highlights, olderUnread, newsletters, attachments }
}

export function homeSender(message: HomeMessage) {
  return message.from?.[0]?.name || message.from?.[0]?.email || 'Unknown sender'
}

export function homeTime(value: string | null | undefined, now: number) {
  const date = new Date(value ?? '')
  if (!Number.isFinite(date.valueOf())) return ''
  return date.toDateString() === new Date(now).toDateString()
    ? date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleDateString([], { month: 'short', day: 'numeric' })
}
