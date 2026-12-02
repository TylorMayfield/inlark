import type { FollowUp } from './jmap-native'

export function followUpDays(value: string) {
  const raw = value.trim()
  if (!/^\d{1,2}$/.test(raw)) return null
  const days = Number(raw)
  return days >= 1 && days <= 90 ? days : null
}

export function dueFollowUps(entries: FollowUp[], now: number) {
  return entries
    .filter((entry) => entry.dueAt <= now)
    .sort((a, b) => a.dueAt - b.dueAt || a.id.localeCompare(b.id))
}

export function followUpMessageFilter<T extends { id: string }>(
  messages: T[],
  surfaced: FollowUp[],
) {
  const ids = new Set(surfaced.map((entry) => entry.emailId))
  return messages.filter((message) => !ids.has(message.id))
}
