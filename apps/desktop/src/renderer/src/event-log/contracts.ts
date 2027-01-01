import type { EventState } from './record'

export type LogEvent = {
  id: number
  /** When it last happened, and first did, in milliseconds. */
  at: number
  since: number
  what: string
  state: EventState
  ms?: number
  reason?: string
  cause?: string
  detail?: string
  /** The start of the account's id. */
  account?: string
  times: number
}
export type LogChanges = {
  events: LogEvent[]
  /** Events before this one are gone. */
  oldest: number
  rev: number
}
export type RunningCommand = { id: number; what: string; since: number }

export interface EventLogServices {
  /** What is new since `after`, or everything after 0. Null when no log is kept. */
  changes(after: number): Promise<LogChanges | null>
  clear(): Promise<void>
  /** Commands that haven't finished. */
  running(): RunningCommand[]
}
