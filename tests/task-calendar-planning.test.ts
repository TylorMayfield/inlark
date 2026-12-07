import { describe, expect, it, vi } from 'vitest'
import {
  decodeCalendar,
  maxEvents,
  type CalendarEvent,
} from '../apps/desktop/src/renderer/src/calendar'
import { LocalCalendarStore } from '../apps/desktop/src/renderer/src/calendar-store'
import {
  eventsOverlap,
  taskCalendarRequest,
  tasksOn,
} from '../apps/desktop/src/renderer/src/calendar-tasks'
import {
  applyPlan,
  parsePlan,
  planningPrompt,
  type PlanItem,
} from '../apps/desktop/src/renderer/src/planning/model'
import {
  blankTask,
  newTask,
  type WorkspaceTask,
} from '../apps/desktop/src/renderer/src/tasks/model'
import { WorkspaceTasksController } from '../apps/desktop/src/renderer/src/tasks/controller'
import type { RepositoryServices } from '../apps/desktop/src/renderer/src/repositories/contracts'

const event: CalendarEvent = {
  id: 'walk',
  title: 'Morning walk',
  date: '2026-12-07',
  endDate: '2026-12-07',
  allDay: false,
  start: '09:00',
  end: '10:00',
  notes: '',
  location: '',
}
function setup(initial: CalendarEvent[] = []) {
  let raw: string | null = JSON.stringify(initial)
  let taskRecords: WorkspaceTask[] = []
  let refuseWrite = false
  const storage = {
    getItem: () => raw,
    setItem: (_key: string, next: string) => {
      if (refuseWrite) throw new Error('Disk full')
      raw = next
    },
  }
  const calendar = new LocalCalendarStore(storage)
  const tasks = new WorkspaceTasksController(
    {
      list: async () => taskRecords,
      change: async (update) => {
        taskRecords = update(taskRecords)
        return taskRecords
      },
    },
    {} as RepositoryServices,
    async () => '[]',
  )
  return {
    calendar,
    tasks,
    raw: () => raw,
    replace: (next: string) => {
      raw = next
    },
    refuse: (next: boolean) => {
      refuseWrite = next
    },
  }
}
function plan(): PlanItem[] {
  return [
    {
      id: crypto.randomUUID(),
      kind: 'task',
      task: { ...blankTask(), title: 'Review mobile release', due: '2026-12-07' },
    },
    {
      id: crypto.randomUUID(),
      kind: 'event',
      event: { ...event, id: crypto.randomUUID(), title: 'Release review' },
    },
  ]
}

describe('task and calendar links', () => {
  it('shows only open tasks on their due dates', () => {
    const task = newTask({
      ...blankTask(),
      title: 'Check onboarding',
      due: event.date,
      repeat: 'weekly',
    })
    const undated = newTask({ ...blankTask(), title: 'Later' })
    expect(
      tasksOn(
        [task, undated, { ...task, id: 'done', completedAt: new Date().toISOString() }],
        event.date,
      ),
    ).toEqual([task])
    expect(tasksOn([task], '2026-12-08')).toEqual([])
  })
  it('prefills a linked time block without changing the task due date', () => {
    const task = newTask({
      ...blankTask(),
      title: 'Review release',
      due: event.date,
      notes: 'Testing checklist',
    })
    expect(taskCalendarRequest(task, false)).toMatchObject({ date: event.date })
    expect(taskCalendarRequest(task, false).event).toBeUndefined()
    expect(taskCalendarRequest(task, true).event).toMatchObject({
      taskId: task.id,
      title: task.title,
      date: task.due,
      endDate: task.due,
      start: '09:00',
      end: '09:30',
      notes: task.notes,
    })
    expect(task.due).toBe(event.date)
  })
  it('retains task links when events are saved and reloaded, rejecting malformed links', () => {
    const linked = { ...event, taskId: 'task-id' }
    expect(decodeCalendar(JSON.stringify([linked]))).toEqual([linked])
    for (const taskId of ['', 17, 'a'.repeat(65)])
      expect(() => decodeCalendar(JSON.stringify([{ ...event, taskId }]))).toThrow(
        'Invalid calendar event',
      )
  })
  it('finds timed and multi-day overlaps without flagging adjacent meetings', () => {
    expect(eventsOverlap(event, { ...event, start: '09:30', end: '10:30' })).toBe(true)
    expect(eventsOverlap(event, { ...event, start: '10:00', end: '11:00' })).toBe(false)
    expect(eventsOverlap(event, { ...event, allDay: true })).toBe(true)
    expect(
      eventsOverlap(event, {
        ...event,
        date: '2026-12-06',
        endDate: '2026-12-07',
        start: '23:00',
        end: '00:00',
      }),
    ).toBe(false)
  })
})

describe('shared local calendar store', () => {
  it('publishes additions immediately and retries stable event IDs without duplicates', () => {
    const s = setup()
    const listener = vi.fn()
    const stop = s.calendar.subscribe(listener)
    const before = s.calendar.getSnapshot()
    s.calendar.add([event])
    expect(s.calendar.getSnapshot()).not.toBe(before)
    expect(listener).toHaveBeenCalledOnce()
    s.calendar.add([event])
    expect(s.calendar.getSnapshot().events).toEqual([event])
    expect(decodeCalendar(s.raw())).toEqual([event])
    stop()
  })
  it('rejects a stale editor snapshot after a same-window planner addition', () => {
    const s = setup([event])
    const editingRaw = s.calendar.getSnapshot().raw
    const added = { ...event, id: 'new', title: 'Plan made with Codex' }
    s.calendar.add([added])
    expect(() => s.calendar.save([{ ...event, title: 'Stale edit' }], editingRaw)).toThrow(
      'changed while',
    )
    expect(decodeCalendar(s.raw())).toEqual([event, added])
  })
  it('protects an external window’s updates and reloads its new snapshot', () => {
    const s = setup([event])
    const editingRaw = s.calendar.getSnapshot().raw
    s.replace(JSON.stringify([{ ...event, title: 'Other window' }]))
    expect(() => s.calendar.save([event], editingRaw)).toThrow('changed while')
    expect(s.calendar.getSnapshot().events[0]!.title).toBe('Other window')
  })
  it('never overwrites unreadable data and does not report failed writes as saved', () => {
    const s = setup()
    s.replace('corrupted')
    expect(() => s.calendar.add([event])).toThrow('could not be read')
    expect(s.raw()).toBe('corrupted')
    s.replace('[]')
    s.calendar.refresh()
    s.refuse(true)
    expect(() => s.calendar.add([event])).toThrow('Disk full')
    expect(s.calendar.getSnapshot().events).toEqual([])
  })
})

describe('Codex workspace planning', () => {
  it('validates mixed tasks and events and strips model-supplied external actions and task IDs', () => {
    const result = parsePlan(
      '```json\n' +
        JSON.stringify([
          {
            kind: 'task',
            title: 'Review billing',
            due: event.date,
            repeat: 'weekly',
            code: { repositoryId: 'untrusted' },
          },
          {
            ...event,
            kind: 'event',
            taskId: 'untrusted',
            googleCalendar: 'primary',
            attendees: ['someone@example.com'],
          },
        ]) +
        '\n```',
    )
    expect(result[0]).toMatchObject({ kind: 'task', task: { title: 'Review billing', code: null } })
    expect(result[1]).toMatchObject({
      kind: 'event',
      event: { title: event.title, date: event.date },
    })
    if (result[1]!.kind !== 'event') throw new Error('Expected event')
    expect(result[1]!.event.taskId).toBeUndefined()
    expect(result[1]!.event).not.toHaveProperty('attendees')
    expect(result[1]!.event.id).not.toBe(event.id)
  })
  it('links a planned time block only to the task explicitly supplied by the app', () => {
    const task = newTask({ ...blankTask(), title: 'Review code', due: event.date })
    const [item] = parsePlan(JSON.stringify([{ ...event, kind: 'event', taskId: 'wrong' }]), {
      task,
    })
    expect(item).toMatchObject({ kind: 'event', event: { taskId: task.id } })
  })
  it('rejects bad ranges, unsupported event recurrence, incomplete proposals, and oversized lists', () => {
    for (const value of [
      [{ ...event, kind: 'event', end: '08:00' }],
      [{ ...event, kind: 'event', date: '2026-02-30' }],
      [{ ...event, kind: 'event', repeat: 'weekly' }],
      [{ kind: 'task', title: 'Review', repeat: 'daily' }],
      [{ kind: 'event', title: 'missing date' }],
      [],
      Array(9).fill({ kind: 'task', title: 'Too many' }),
    ])
      expect(() => parsePlan(JSON.stringify(value))).toThrow()
  })
  it('uses today for relative dates, selected day for context, and bounds the UTF-8 prompt', () => {
    const prompt = planningPrompt(
      'Tomorrow at 10am',
      { date: '2026-12-18', events: [event] },
      '2026-12-07',
    )
    expect(prompt).toContain('Today is 2026-12-07')
    expect(prompt).toContain('"selectedDate":"2026-12-18"')
    expect(prompt).toContain('Resolve tomorrow/next week against today')
    expect(() => planningPrompt('界'.repeat(1500))).toThrow('shorter')
  })
  it('adds both item types exactly once, even if the same plan is applied twice', async () => {
    const s = setup()
    const items = plan()
    const first = await applyPlan(items, s.tasks, s.calendar)
    const second = await applyPlan(items, s.tasks, s.calendar)
    expect(first).toEqual(second)
    expect(s.tasks.getSnapshot().tasks).toHaveLength(1)
    expect(s.calendar.getSnapshot().events).toHaveLength(1)
  })
  it('retries a partial durable-write failure without duplicating already saved tasks', async () => {
    const s = setup()
    const items = plan()
    s.refuse(true)
    await expect(applyPlan(items, s.tasks, s.calendar)).rejects.toThrow('Tasks were saved')
    expect(s.tasks.getSnapshot().tasks).toHaveLength(1)
    expect(s.calendar.getSnapshot().events).toHaveLength(0)
    s.refuse(false)
    await applyPlan(items, s.tasks, s.calendar)
    expect(s.tasks.getSnapshot().tasks).toHaveLength(1)
    expect(s.calendar.getSnapshot().events).toHaveLength(1)
  })
  it('preflights calendar capacity before saving either half of a mixed plan', async () => {
    const s = setup(
      Array.from({ length: maxEvents }, (_, index) => ({ ...event, id: `event-${index}` })),
    )
    await expect(applyPlan(plan(), s.tasks, s.calendar)).rejects.toThrow('calendar is full')
    expect(s.tasks.getSnapshot().tasks).toBeUndefined()
    expect(s.calendar.getSnapshot().events).toHaveLength(maxEvents)
  })
  it('rejects an event linked to a deleted or completed task before writing anything', async () => {
    const s = setup()
    const item: PlanItem = {
      id: crypto.randomUUID(),
      kind: 'event',
      event: { ...event, taskId: 'missing' },
    }
    await expect(applyPlan([item], s.tasks, s.calendar)).rejects.toThrow('no longer open')
    expect(s.calendar.getSnapshot().events).toEqual([])
  })
  it('refuses invalid edits before a mixed plan can save its valid tasks', async () => {
    const s = setup()
    const items = plan()
    if (items[1]!.kind !== 'event') throw new Error('Expected event')
    items[1]!.event.end = '08:00'
    await expect(applyPlan(items, s.tasks, s.calendar)).rejects.toThrow('End must be after')
    expect(s.tasks.getSnapshot().tasks).toBeUndefined()
  })
})
