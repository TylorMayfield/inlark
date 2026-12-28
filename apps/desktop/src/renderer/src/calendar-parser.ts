import type { ParsedFeed } from './calendar-feed-parser'
import type { CalendarInvite } from './calendar-invite'

export type CalendarParserRequest =
  { kind: 'feed'; text: string } | { kind: 'invite'; text: string; account: string }

/** Calendar files come from outside, so they are read off the main thread and given up on in time. */
function parse<T>(request: CalendarParserRequest, problem: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./calendar-parser.worker.ts', import.meta.url), {
      type: 'module',
    })
    const stop = (value: T | null) => {
      window.clearTimeout(timer)
      worker.terminate()
      if (value) resolve(value)
      else reject(new Error(problem))
    }
    const timer = window.setTimeout(() => stop(null), 4000)
    worker.onmessage = (event: MessageEvent<T | null>) => stop(event.data)
    worker.onerror = () => stop(null)
    worker.postMessage(request)
  })
}

export const readCalendarFeed = (text: string) =>
  parse<ParsedFeed>({ kind: 'feed', text }, 'This calendar feed could not be read.')
export const readCalendarInvites = (text: string, account: string) =>
  parse<CalendarInvite[]>({ kind: 'invite', text, account }, 'This invite could not be read.')
