import { areaOf, areas, labelOf, type Area } from './catalog'
import type { LogChanges, LogEvent } from './contracts'

export type Filter = { area: Area | 'all'; problems: boolean }

export const isProblem = ({ state }: LogEvent) => state === 'failed' || state === 'retrying'

/** Adds what changed to what is known, newest first. */
export function merge(known: readonly LogEvent[], { events, oldest }: LogChanges): LogEvent[] {
  const byId = new Map(known.map((event) => [event.id, event]))
  for (const event of events) byId.set(event.id, event)
  return [...byId.values()]
    .filter((event) => event.id >= oldest)
    .sort((a, b) => b.at - a.at || b.id - a.id)
}

export const filtered = (events: readonly LogEvent[], { area, problems }: Filter) =>
  events.filter(
    (event) => (area === 'all' || areaOf(event.what) === area) && (!problems || isProblem(event)),
  )

const dayOf = (at: number) => new Date(at).toDateString()

export function byDay(events: readonly LogEvent[], now: number) {
  const days: { day: string; label: string; events: LogEvent[] }[] = []
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  for (const event of events) {
    const day = dayOf(event.at)
    if (days.at(-1)?.day !== day)
      days.push({
        day,
        label:
          day === dayOf(now)
            ? 'Today'
            : day === yesterday.toDateString()
              ? 'Yesterday'
              : new Date(event.at).toLocaleDateString(undefined, {
                  weekday: 'long',
                  month: 'long',
                  day: 'numeric',
                }),
        events: [],
      })
    days.at(-1)!.events.push(event)
  }
  return days
}

export const clock = (at: number) =>
  new Date(at).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  })

export function duration(ms: number) {
  if (ms < 1000) return `${ms} ms`
  if (ms < 59_950) return `${(ms / 1000).toFixed(1)} s`
  const seconds = Math.round(ms / 1000)
  return `${Math.floor(seconds / 60)} min ${seconds % 60} s`
}

const states = { done: 'Done', failed: 'Failed', retrying: 'Trying again', noted: 'Noted' }
export const stateLabel = (event: LogEvent) => states[event.state]

/** Most lines a report holds. */
export const reportLimit = 500

/** The listed events as text, for sending to whoever looks into a problem. */
export function report(events: readonly LogEvent[], all: readonly LogEvent[], now: number) {
  const accounts = new Map<string, number>()
  // Numbered over the whole log, so a filter doesn't change which account is which.
  for (const { account } of [...all].sort((a, b) => a.id - b.id))
    if (account && !accounts.has(account)) accounts.set(account, accounts.size + 1)
  const version = all.find((event) => event.what === 'app_start')?.detail
  const lines = events
    .slice(0, reportLimit)
    .map((event) =>
      [
        `${new Date(event.at).toLocaleDateString()} ${clock(event.at)}`,
        stateLabel(event),
        areas[areaOf(event.what)],
        labelOf(event.what),
        event.detail,
        event.account && `account ${accounts.get(event.account)}`,
        event.ms !== undefined && duration(event.ms),
        event.times > 1 && `${event.times} times since ${clock(event.since)}`,
        event.reason,
        event.cause,
      ]
        .filter(Boolean)
        .join(' | '),
    )
  return [
    ['inlark activity', version, new Date(now).toLocaleString()].filter(Boolean).join(' | '),
    ...(events.length > reportLimit ? [`Newest ${reportLimit} of ${events.length}`] : []),
    '',
    ...lines,
  ].join('\n')
}
