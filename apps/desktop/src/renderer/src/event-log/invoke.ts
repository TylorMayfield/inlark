import { invoke as call, type InvokeArgs, type InvokeOptions } from '@tauri-apps/api/core'
import type { EventLogServices } from './contracts'
import { describe, describeMistake, type Report } from './record'

/** Enough to gather what happens together, and short enough to look immediate. */
const gather = 250

const native = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
let waiting: Report[] = []
let timer: ReturnType<typeof setTimeout> | undefined
let sequence = 0
const running = new Map<number, { what: string; since: number }>()

function flush() {
  clearTimeout(timer)
  timer = undefined
  const events = waiting
  waiting = []
  // The log must never get in the way of what it writes about.
  if (events.length) void call('event_log_record', { events }).catch(() => {})
}

function report(event: Report | undefined) {
  if (!event || !native()) return
  waiting.push(event)
  timer ??= setTimeout(flush, gather)
}

/** Runs a native command and writes down how it went. Every screen uses this one. */
export async function invoke<T>(
  command: string,
  args?: InvokeArgs,
  options?: InvokeOptions,
): Promise<T> {
  const from = Date.now()
  const id = ++sequence
  running.set(id, { what: command, since: from })
  // Files are sent as plain bytes, which say nothing about the command.
  const named =
    args && !Array.isArray(args) && !(args instanceof ArrayBuffer) && !ArrayBuffer.isView(args)
      ? (args as Record<string, unknown>)
      : undefined
  try {
    const result = await (options ? call<T>(command, args, options) : call<T>(command, args))
    report(describe(command, named, { result }, from, Date.now()))
    return result
  } catch (error) {
    report(describe(command, named, { error, failed: true }, from, Date.now()))
    throw error
  } finally {
    running.delete(id)
  }
}

export function reportCrash(cause: unknown) {
  report(describeMistake('screen_crash', cause, Date.now()))
}

/** Writes down mistakes that no screen caught. */
export function watchForMistakes() {
  const mistake = (cause: unknown) => report(describeMistake('screen_error', cause, Date.now()))
  window.addEventListener('error', (event) => mistake(event.error))
  window.addEventListener('unhandledrejection', (event) => mistake(event.reason))
  window.addEventListener('pagehide', flush)
}

export const eventLogServices: EventLogServices = {
  changes: (after) => call('event_log_changes', { after }),
  clear: () => call('event_log_clear'),
  running: () => [...running].map(([id, entry]) => ({ id, ...entry })),
}
