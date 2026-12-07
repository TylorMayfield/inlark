import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from 'react'
import { localCalendarStore, type LocalCalendarStore } from './calendar-store'

const CalendarContext = createContext<LocalCalendarStore | null>(null)
export function LocalCalendarProvider({
  calendar,
  children,
}: {
  calendar: LocalCalendarStore
  children: ReactNode
}) {
  return <CalendarContext.Provider value={calendar}>{children}</CalendarContext.Provider>
}
export function useLocalCalendar() {
  const supplied = useContext(CalendarContext)
  const [calendar] = useState(() => supplied ?? localCalendarStore())
  const snapshot = useSyncExternalStore(calendar.subscribe, calendar.getSnapshot)
  return { calendar, ...snapshot }
}
