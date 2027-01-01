import { useEffect, useEffectEvent, useRef } from 'react'
import type { CalendarEvent } from '../calendar'
import { eventCall, type Call } from '../calendar-call'
import { openContextLink } from '../ContextMenus'
import { useLocalCalendar } from '../use-local-calendar'
import { useNotch } from './runtime'

const before = 5 * 60_000
const after = 10 * 60_000

export type StartingCall = { id: string; title: string; starts: number; call: Call }

/** Calls that start within five minutes, or did in the last ten. */
export function startingCalls(events: readonly CalendarEvent[], now: number): StartingCall[] {
  const found = new Map<string, StartingCall>()
  for (const event of events) {
    if (event.allDay) continue
    const starts = new Date(`${event.date}T${event.start}`).getTime()
    if (!(now >= starts - before && now < starts + after)) continue
    if (now >= new Date(`${event.endDate}T${event.end}`).getTime()) continue
    const call = eventCall(event)
    if (!call) continue
    // The same meeting can be in several calendars.
    const id = `call:${starts}:${call.url}`
    if (!found.has(id)) found.set(id, { id, title: event.title.trim() || 'Call', starts, call })
  }
  return [...found.values()]
}

/** Offers each call in the notch once, shortly before it starts. */
export function useCallAlerts(synced: readonly CalendarEvent[]) {
  const notch = useNotch()
  const { events } = useLocalCalendar()
  const told = useRef(new Set<string>())
  const look = useEffectEvent(() => {
    for (const { id, title, starts, call } of startingCalls([...events, ...synced], Date.now())) {
      if (told.current.has(id)) continue
      told.current.add(id)
      notch?.announce({
        id,
        kind: 'call',
        title,
        detail: '',
        starts,
        until: starts + after,
        action: 'Join',
        run: async () => {
          await openContextLink(call.url)
        },
      })
    }
  })
  const on = !!notch
  useEffect(() => {
    if (!on) return
    look()
    const timer = setInterval(look, 20_000)
    return () => clearInterval(timer)
  }, [on, events, synced])
}
