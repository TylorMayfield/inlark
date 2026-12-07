import { dateKey, type CalendarEvent } from './calendar'
import type { WorkspaceTask } from './tasks/model'

export type CalendarRequest = { date: string; sequence: number; event?: CalendarEvent }
export const tasksOn = (tasks: WorkspaceTask[], date: string) =>
  tasks
    .filter((task) => !task.completedAt && task.due === date)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
export function taskCalendarRequest(task: WorkspaceTask, schedule: boolean): CalendarRequest {
  const date = task.due || dateKey()
  return {
    date,
    sequence: Date.now(),
    ...(schedule
      ? {
          event: {
            id: '',
            title: task.title.slice(0, 120),
            date,
            endDate: date,
            allDay: false,
            start: '09:00',
            end: '09:30',
            location: '',
            notes: task.notes.slice(0, 1000),
            taskId: task.id,
          },
        }
      : {}),
  }
}
export function eventsOverlap(a: CalendarEvent, b: CalendarEvent): boolean {
  const start = (event: CalendarEvent) => `${event.date}T${event.allDay ? '00:00' : event.start}`
  const end = (event: CalendarEvent) =>
    event.allDay ? `${event.endDate}T24:00` : `${event.endDate}T${event.end}`
  return start(a) < end(b) && start(b) < end(a)
}
