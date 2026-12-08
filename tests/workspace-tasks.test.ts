import { describe, expect, it, vi } from 'vitest'
import {
  blankTask,
  completeTask,
  dateValue,
  handoffPrompt,
  localDate,
  newTask,
  nextDue,
  parseTaskProposals,
  reopenTask,
  taskPlanPrompt,
  validateDraft,
  visibleTasks,
  type TaskDraft,
  type WorkspaceTask,
} from '../apps/desktop/src/renderer/src/tasks/model'
import { WorkspaceTasksController } from '../apps/desktop/src/renderer/src/tasks/controller'
import type { TaskStorage } from '../apps/desktop/src/renderer/src/tasks/storage'
import type { RepositoryServices } from '../apps/desktop/src/renderer/src/repositories/contracts'

const draft = (change: Partial<TaskDraft> = {}): TaskDraft => ({
  ...blankTask(),
  title: 'Review mobile release',
  ...change,
})
const now = new Date(2026, 11, 7, 12)
const code = {
  accountId: 'personal',
  projectId: 'mobile',
  repositoryId: 'repo',
  label: 'TylorMayfield/PuppyOnTrack',
  section: 'qa' as const,
}
function memory(initial: WorkspaceTask[] = []): TaskStorage {
  let tasks = structuredClone(initial)
  return {
    list: async () => structuredClone(tasks),
    change: async (update) => {
      tasks = structuredClone(update(structuredClone(tasks)))
      return structuredClone(tasks)
    },
  }
}
function setup(initial: WorkspaceTask[] = []) {
  const storage = memory(initial)
  let runs = new Map<string, { id: string; state: string; result?: string }>()
  const list = vi.fn(async () => [...runs.values()])
  const create = vi.fn(async () => {
    const task = { id: `native-${runs.size}`, state: 'queued' }
    runs.set(task.id, task)
    return task
  })
  const start = vi.fn(async (_repository: string, id: string) => {
    if (runs.get(id)?.state !== 'queued') throw new Error('This task has already run.')
    runs.get(id)!.state = 'running'
  })
  const reply = vi.fn(async (_repository: string, id: string) => {
    runs.get(id)!.state = 'running'
  })
  const localStatus = vi.fn(async () => ({
    path: '/workspace/repo',
    branch: 'main',
    operation: null,
  }))
  const repositories = {
    local: { status: localStatus },
    tasks: { list, create, start, reply },
  } as unknown as RepositoryServices
  const ai = vi.fn(async (_prompt: string) => 'A useful answer')
  const controller = new WorkspaceTasksController(storage, repositories, ai)
  return { controller, storage, repositories, ai, runs, list, create, start, reply, localStatus }
}

describe('workspace task recurrence', () => {
  it('uses local dates and rejects invalid calendar dates', () => {
    expect(localDate(now)).toBe('2026-12-07')
    expect(dateValue('2026-02-30')).toBeNull()
    expect(dateValue('2026-12-07T00:00:00Z')).toBeNull()
    expect(() => validateDraft(draft({ repeat: 'weekly' }))).toThrow('first due date')
    expect(() => validateDraft(draft({ due: '2026-02-30' }))).toThrow('valid due date')
  })
  it('keeps month-end and leap-day anchors across short months and years', () => {
    const monthly = { due: '2027-01-31', repeat: 'monthly' as const, anchorDay: 31 }
    expect(nextDue(monthly, '2027-01-31')).toBe('2027-02-28')
    expect(nextDue({ ...monthly, due: '2027-02-28' }, '2027-02-28')).toBe('2027-03-31')
    expect(nextDue({ due: '2024-02-29', repeat: 'yearly', anchorDay: 29 }, '2027-03-01')).toBe(
      '2028-02-29',
    )
  })
  it('skips weekends and missed occurrences while preserving the original weekly cadence', () => {
    expect(nextDue({ due: '2026-12-04', repeat: 'weekdays', anchorDay: 4 }, '2026-12-05')).toBe(
      '2026-12-07',
    )
    expect(nextDue({ due: '2026-12-01', repeat: 'weekly', anchorDay: 1 }, '2026-12-09')).toBe(
      '2026-12-15',
    )
    expect(nextDue({ due: '2026-12-01', repeat: 'daily', anchorDay: 1 }, '2026-12-09')).toBe(
      '2026-12-10',
    )
    expect(nextDue({ due: '2026-12-15', repeat: 'weekly', anchorDay: 15 }, '2026-12-07')).toBe(
      '2026-12-22',
    )
  })
  it('completes atomically, preserves history, and creates one fresh occurrence', () => {
    const task = {
      ...newTask(draft({ due: '2026-12-07', repeat: 'weekly', code }), now),
      handoff: {
        kind: 'repository' as const,
        state: 'completed' as const,
        taskId: 'native',
        repositoryId: 'repo',
      },
    }
    const completed = completeTask([task], task.id, now)
    expect(completed).toHaveLength(2)
    expect(completed[0]!.completedAt).toBe(now.toISOString())
    expect(completed[1]).toMatchObject({
      title: task.title,
      seriesId: task.id,
      due: '2026-12-14',
      code,
      completedAt: null,
      handoff: null,
    })
    expect(completeTask(completed, task.id, now)).toHaveLength(2)
    const reopened = reopenTask(completed, task.id, now)
    expect(reopened[0]).toMatchObject({ repeat: 'none', completedAt: null })
    expect(reopened[1]!.repeat).toBe('weekly')
    expect(completeTask(reopened, task.id, now)).toHaveLength(2)
  })
  it('protects a running handoff from completion', () => {
    const task = {
      ...newTask(draft(), now),
      handoff: { kind: 'answer' as const, state: 'running' as const },
    }
    expect(() => completeTask([task], task.id, now)).toThrow('Wait for the assistant')
  })
  it('filters and searches task notes and Code links without mixing completed tasks into open lists', () => {
    const open = newTask(draft({ code, due: '2026-12-07', repeat: 'weekly' }), now)
    const done = { ...newTask(draft({ notes: 'other task' }), now), completedAt: now.toISOString() }
    expect(visibleTasks([open, done], 'all', 'puppy release')).toEqual([open])
    expect(visibleTasks([open, done], 'completed', '')).toEqual([done])
    expect(visibleTasks([open, done], 'repeating', '')).toEqual([open])
  })
})

describe('Codex task proposals', () => {
  it('accepts a bounded JSON proposal and ignores model-supplied links and internal state', () => {
    expect(
      parseTaskProposals(
        '```json\n[{"title":"Check the release","repeat":"weekly","due":"2026-12-07","code":{"repositoryId":"wrong"},"completedAt":"now"}]\n```',
      ),
    ).toEqual([draft({ title: 'Check the release', due: '2026-12-07', repeat: 'weekly' })])
    expect(() => parseTaskProposals('not json')).toThrow('unreadable')
    expect(() => parseTaskProposals(JSON.stringify(Array(9).fill({ title: 'too many' })))).toThrow(
      'eight',
    )
    expect(() => parseTaskProposals('[{"title":"Missing date","repeat":"daily"}]')).toThrow(
      'first due date',
    )
  })
  it('bounds the actual UTF-8 prompt and includes an explicit local date', () => {
    expect(taskPlanPrompt('Review tests', '2026-12-07')).toContain('Today is 2026-12-07')
    expect(() => taskPlanPrompt('界'.repeat(1500))).toThrow('request')
    expect(handoffPrompt(draft({ code }))).toContain('QA & user flows')
  })
})

describe('durable task operations and handoff', () => {
  it('proposes without saving or starting; manual and accepted tasks survive a new controller', async () => {
    const s = setup()
    s.ai.mockResolvedValue('[{"title":"Run mobile tests"}]')
    const proposals = await s.controller.propose('Prepare a release')
    expect(await s.storage.list()).toEqual([])
    expect(s.create).not.toHaveBeenCalled()
    await s.controller.add(proposals)
    const reopened = new WorkspaceTasksController(s.storage, s.repositories, s.ai)
    await reopened.load()
    expect(reopened.getSnapshot().tasks?.[0]!.title).toBe('Run mobile tests')
  })
  it('does not acknowledge a failed durable write', async () => {
    const s = setup()
    const failed = new WorkspaceTasksController(
      {
        ...s.storage,
        change: async () => {
          throw new Error('Disk full')
        },
      },
      s.repositories,
      s.ai,
    )
    await expect(failed.add([draft()])).rejects.toThrow('Disk full')
    expect(failed.getSnapshot()).toMatchObject({
      tasks: undefined,
      error: 'Disk full',
      working: [],
    })
  })
  it('rejects stale edits and resets handoff when instructions change', async () => {
    const task = {
      ...newTask(draft({ code }), now),
      handoff: {
        kind: 'repository' as const,
        state: 'failed' as const,
        repositoryId: 'repo',
        taskId: 'native',
      },
    }
    const s = setup([task])
    await s.controller.save(task.id, task.version, draft({ title: 'Updated', code }))
    await expect(s.controller.save(task.id, task.version, draft())).rejects.toThrow('changed')
    expect((await s.storage.list())[0]).toMatchObject({
      title: 'Updated',
      handoff: null,
      completedAt: null,
      id: task.id,
    })
  })
  it('saves the native run ID before starting, follows results, and keeps human completion separate', async () => {
    const task = newTask(draft({ code }), now)
    const s = setup([task])
    s.start.mockImplementationOnce(async (_repo, id) => {
      expect((await s.storage.list())[0]!.handoff).toMatchObject({ taskId: id, state: 'queued' })
      s.runs.get(id)!.state = 'running'
    })
    await s.controller.handoff(task.id)
    expect(s.create).toHaveBeenCalledWith('repo', {
      title: task.title,
      prompt: handoffPrompt(task),
    })
    expect((await s.storage.list())[0]!.handoff?.state).toBe('running')
    s.runs.get('native-0')!.state = 'completed'
    s.runs.get('native-0')!.result = 'Tests passed'
    await s.controller.reconcile()
    expect((await s.storage.list())[0]).toMatchObject({
      completedAt: null,
      handoff: { state: 'completed', result: 'Tests passed' },
    })
    // A follow-up started in Code is reflected in Tasks too.
    s.runs.get('native-0')!.state = 'running'
    await s.controller.reconcile()
    expect((await s.storage.list())[0]!.handoff?.state).toBe('running')
  })
  it('retries a rejected queued start without creating duplicate native tasks', async () => {
    const task = newTask(draft({ code }), now)
    const s = setup([task])
    s.start.mockRejectedValueOnce(new Error('Codex is not installed'))
    await expect(s.controller.handoff(task.id)).rejects.toThrow('not installed')
    await s.controller.handoff(task.id)
    expect(s.create).toHaveBeenCalledTimes(1)
    expect(s.start).toHaveBeenCalledTimes(2)
  })
  it('continues a failed native run through reply instead of starting it twice', async () => {
    const task = newTask(draft({ code }), now)
    const s = setup([task])
    await s.controller.handoff(task.id)
    s.runs.get('native-0')!.state = 'failed'
    await s.controller.reconcile()
    await s.controller.handoff(task.id)
    expect(s.create).toHaveBeenCalledTimes(1)
    expect(s.start).toHaveBeenCalledTimes(1)
    expect(s.reply).toHaveBeenCalledTimes(1)
  })
  it('checks native Unicode payload limits before creating a run', async () => {
    const task = newTask(draft({ title: '界'.repeat(60), code }), now)
    const s = setup([task])
    await expect(s.controller.handoff(task.id)).rejects.toThrow('title is too long')
    expect(s.create).not.toHaveBeenCalled()
  })
  it('does not overwrite an edited task with a stale status response', async () => {
    const task = newTask(draft({ code }), now)
    const s = setup([task])
    await s.controller.handoff(task.id)
    s.runs.get('native-0')!.state = 'completed'
    await s.controller.reconcile()
    const before = (await s.storage.list())[0]!
    let release!: (runs: { id: string; state: string }[]) => void
    s.list.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve
        }),
    )
    const syncing = s.controller.reconcile()
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    await s.controller.save(task.id, before.version, draft({ title: 'New instructions', code }))
    release([{ id: 'native-0', state: 'failed' }])
    await syncing
    expect((await s.storage.list())[0]).toMatchObject({ title: 'New instructions', handoff: null })
  })
  it('stores text-only results and recovers interrupted standalone requests', async () => {
    const task = newTask(draft(), now)
    const s = setup([task])
    await s.controller.handoff(task.id)
    expect((await s.storage.list())[0]!.handoff).toEqual({
      kind: 'answer',
      state: 'completed',
      result: 'A useful answer',
    })
    expect(s.create).not.toHaveBeenCalled()
    const interrupted = {
      ...newTask(draft(), now),
      handoff: { kind: 'answer' as const, state: 'running' as const },
    }
    const reopened = setup([interrupted])
    await reopened.controller.reconcile()
    expect((await reopened.storage.list())[0]!.handoff?.state).toBe('interrupted')
  })
  it('uses integration-aware execution for answers and keeps generation separate', async () => {
    const task = newTask(draft({ title: 'Check RevenueCat downloads' }), now)
    const s = setup([task])
    s.ai.mockResolvedValue('[{"title":"Review downloads"}]')
    const execute = vi.fn(async () => 'New customers: 42 over the last 28 days.')
    const controller = new WorkspaceTasksController(s.storage, s.repositories, s.ai, execute)
    await controller.propose('Review downloads')
    expect(execute).not.toHaveBeenCalled()
    await controller.handoff(task.id)
    expect(execute).toHaveBeenCalledWith(handoffPrompt(task), false)
    expect(s.ai).toHaveBeenCalledTimes(1)
    expect((await s.storage.list())[0]).toMatchObject({
      completedAt: null,
      handoff: { state: 'completed', result: 'New customers: 42 over the last 28 days.' },
    })
    execute.mockResolvedValueOnce('Updated new customers: 43.')
    await controller.handoff(task.id)
    expect(execute).toHaveBeenCalledTimes(2)
    expect(await s.storage.list()).toHaveLength(1)
    expect((await s.storage.list())[0]!.handoff?.result).toBe('Updated new customers: 43.')
    expect(s.create).not.toHaveBeenCalled()
  })
  it('does not rerun a completed repository handoff', async () => {
    const task = {
      ...newTask(draft({ code }), now),
      handoff: {
        kind: 'repository' as const,
        state: 'completed' as const,
        taskId: 'native',
        repositoryId: 'repo',
      },
    }
    const s = setup([task])
    await expect(s.controller.handoff(task.id)).rejects.toThrow('already has a run')
    expect(s.create).not.toHaveBeenCalled()
    expect(s.start).not.toHaveBeenCalled()
  })
  it('shares RevenueCat with an answer only when switched on for that run', async () => {
    const task = newTask(draft({ title: 'Check downloads' }), now)
    const s = setup([task])
    const execute = vi.fn(async (_prompt: string, _include?: boolean) => 'Done')
    const controller = new WorkspaceTasksController(s.storage, s.repositories, s.ai, execute)
    await controller.handoff(task.id)
    expect(execute).toHaveBeenLastCalledWith(expect.any(String), false)
    await controller.handoff(task.id, { includeRevenueCat: true })
    expect(execute).toHaveBeenLastCalledWith(expect.any(String), true)
  })
  it('keeps the previous answer during a rerun and after a failed refresh', async () => {
    const task = {
      ...newTask(draft({ title: 'Check RevenueCat downloads' }), now),
      handoff: { kind: 'answer' as const, state: 'completed' as const, result: 'Previous figures' },
    }
    const s = setup([task])
    const execute = vi.fn(async () => {
      expect((await s.storage.list())[0]!.handoff).toMatchObject({
        state: 'running',
        result: 'Previous figures',
      })
      throw new Error('Codex is offline')
    })
    const controller = new WorkspaceTasksController(s.storage, s.repositories, s.ai, execute)
    await expect(controller.handoff(task.id)).rejects.toThrow('offline')
    expect((await s.storage.list())[0]!.handoff).toMatchObject({
      state: 'failed',
      result: 'Previous figures',
    })
    expect(controller.getSnapshot().error).toBe('Codex is offline')
  })
})
