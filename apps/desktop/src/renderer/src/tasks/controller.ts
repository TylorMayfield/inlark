import type { RepositoryServices } from '../repositories/contracts'
import type { TaskStorage } from './storage'
import { parsePlan, planningPrompt, type PlanningRequest } from '../planning/model'
import {
  completeTask,
  handoffPrompt,
  newTask,
  parseTaskProposals,
  reopenTask,
  taskDraft,
  taskPlanPrompt,
  validateDraft,
  blankTask,
  type TaskCodeLink,
  type TaskDraft,
  type TaskHandoff,
  type WorkspaceTask,
} from './model'

type TaskAI = (prompt: string) => Promise<string>
type TaskRunner = (prompt: string, includeRevenueCat?: boolean) => Promise<string>
export type TaskSnapshot = { tasks: WorkspaceTask[] | undefined; error: string; working: string[] }
export class WorkspaceTasksController {
  private snapshot: TaskSnapshot = { tasks: undefined, error: '', working: [] }
  private listeners = new Set<() => void>()
  private locks = new Set<string>()
  constructor(
    private storage: TaskStorage,
    private repositories: RepositoryServices,
    private ai: TaskAI,
    private executeTask: TaskRunner = ai,
  ) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  getSnapshot = () => this.snapshot
  private publish(change: Partial<TaskSnapshot>) {
    this.snapshot = { ...this.snapshot, ...change }
    this.listeners.forEach((listener) => listener())
  }
  private async operation<T>(key: string, run: () => Promise<T>): Promise<T> {
    if (this.locks.has(key)) throw new Error('This task is already being updated.')
    this.locks.add(key)
    this.publish({ working: [...this.locks], error: '' })
    try {
      return await run()
    } catch (cause) {
      this.publish({
        error:
          cause instanceof Error
            ? cause.message
            : typeof cause === 'string'
              ? cause
              : 'Could not save your tasks. Try again.',
      })
      throw cause
    } finally {
      this.locks.delete(key)
      this.publish({ working: [...this.locks] })
    }
  }
  private async change(update: (tasks: WorkspaceTask[]) => WorkspaceTask[]) {
    const tasks = await this.storage.change(update)
    this.publish({ tasks })
    return tasks
  }
  load = () =>
    this.operation('load', async () => {
      const tasks = await this.storage.list()
      this.publish({ tasks })
    })
  add = (drafts: TaskDraft[]) =>
    this.operation('create', async () => {
      const added = drafts.map((draft) => newTask(draft))
      await this.change((tasks) => [...tasks, ...added])
      return added
    })
  addPlanned = (drafts: { id: string; draft: TaskDraft }[]) =>
    this.operation('create', async () => {
      const added = drafts.map(({ id, draft }) => {
        if (!/^[\da-f-]{36}$/i.test(id))
          throw new Error('This plan has an invalid task ID. Generate it again.')
        return { ...newTask(draft), id, seriesId: id }
      })
      const saved = await this.change((tasks) => [
        ...tasks,
        ...added.filter((task) => !tasks.some(({ id }) => id === task.id)),
      ])
      return added.map((task) => saved.find(({ id }) => id === task.id)!)
    })
  /** Mirror a Plan card into Tasks. Safe to repeat: one task per native run. */
  trackRepositoryTask = (
    code: TaskCodeLink,
    run: {
      id: string
      title: string
      prompt: string
      state: TaskHandoff['state']
      result?: string | null
    },
  ) =>
    this.operation(`track:${run.id}`, async () => {
      const draft: TaskDraft = {
        ...blankTask(),
        title: run.title.trim().slice(0, 160),
        notes: run.prompt.slice(0, 12000),
        code: { ...code, section: 'tasks' },
      }
      validateDraft(draft)
      await this.change((tasks) =>
        tasks.some((task) => task.handoff?.taskId === run.id)
          ? tasks
          : [
              ...tasks,
              {
                ...newTask(draft),
                completedAt: run.state === 'completed' ? new Date().toISOString() : null,
                handoff: {
                  kind: 'repository',
                  repositoryId: code.repositoryId,
                  taskId: run.id,
                  state: run.state,
                  result: run.result ?? undefined,
                },
              },
            ],
      )
    })
  save = (id: string, version: number, draft: TaskDraft) =>
    this.operation(id, async () => {
      validateDraft(draft)
      await this.change((tasks) => {
        if (!tasks.some((task) => task.id === id))
          throw new Error(
            'This task is no longer available. Refresh Tasks to load the latest list.',
          )
        return tasks.map((task) => {
          if (task.id !== id) return task
          if (task.version !== version)
            throw new Error(
              'This task changed while you were editing. Close the editor and reopen it to load the latest version.',
            )
          if (task.handoff?.state === 'running')
            throw new Error('Wait for the assistant to finish before editing this task.')
          const nextDraft = taskDraft(draft)
          const changed =
            task.title !== nextDraft.title ||
            task.notes !== nextDraft.notes ||
            JSON.stringify(task.code) !== JSON.stringify(nextDraft.code)
          return {
            ...task,
            ...nextDraft,
            handoff: changed ? null : task.handoff,
            anchorDay: task.due !== draft.due ? Number(draft.due.slice(8)) : task.anchorDay,
            version: task.version + 1,
            updatedAt: new Date().toISOString(),
          }
        })
      })
    })
  complete = (id: string) =>
    this.operation(id, () => this.change((tasks) => completeTask(tasks, id)))
  reopen = (id: string) => this.operation(id, () => this.change((tasks) => reopenTask(tasks, id)))
  remove = (id: string) =>
    this.operation(id, () =>
      this.change((tasks) => {
        if (tasks.find((task) => task.id === id)?.handoff?.state === 'running')
          throw new Error('Wait for the assistant to finish before deleting this task.')
        return tasks.filter((task) => task.id !== id)
      }),
    )
  propose = (request: string) =>
    this.operation('generate', async () =>
      parseTaskProposals(await this.ai(taskPlanPrompt(request))),
    )
  proposePlan = (request: string, context: PlanningRequest) =>
    this.operation('generate', async () =>
      parsePlan(await this.ai(planningPrompt(request, context)), context),
    )

  /** Persist the native run ID before starting; retries reuse the same run. */
  handoff = (id: string, { includeRevenueCat = false } = {}) =>
    this.operation(id, async () => {
      let task: WorkspaceTask | undefined
      await this.change((tasks) => {
        task = tasks.find((item) => item.id === id)
        if (!task || task.completedAt) throw new Error('Reopen this task before handing it off.')
        if (
          task.handoff?.state === 'running' ||
          (task.handoff?.state === 'completed' && task.handoff.kind === 'repository')
        )
          throw new Error('This task already has a run. Open its result to continue.')
        return tasks
      })
      const current = task!
      if (current.code) {
        if (new TextEncoder().encode(current.title).length > 160)
          throw new Error(
            'This task title is too long to hand off. Shorten it before handing it off.',
          )
        if (new TextEncoder().encode(handoffPrompt(current)).length > 16000)
          throw new Error(
            'These notes are too long to hand off. Shorten them before handing this task off.',
          )
        const status = await this.repositories.local.status(current.code.repositoryId)
        if (!status)
          throw new Error(
            'Open this repository in Code and clone it or choose its local folder first.',
          )
        if (!status.branch || status.operation)
          throw new Error('Finish the current Git operation in Code before running this task.')
        const run =
          current.handoff?.kind === 'repository' &&
          current.handoff.repositoryId === current.code.repositoryId &&
          current.handoff.taskId
            ? { id: current.handoff.taskId }
            : await this.repositories.tasks.create(current.code.repositoryId, {
                title: current.title,
                prompt: handoffPrompt(current),
              })
        await this.patchHandoff(id, {
          kind: 'repository',
          repositoryId: current.code.repositoryId,
          taskId: run.id,
          state: 'queued',
        })
        try {
          const native = (await this.repositories.tasks.list(current.code.repositoryId)).find(
            (task) => task.id === run.id,
          )
          if (native?.state === 'completed' || native?.state === 'running') {
            await this.patchHandoff(id, {
              kind: 'repository',
              repositoryId: current.code.repositoryId,
              taskId: run.id,
              state: native.state,
              result: native.result ?? undefined,
            })
            return
          }
          if (native && native.state !== 'queued')
            await this.repositories.tasks.reply(
              current.code.repositoryId,
              run.id,
              'Continue this task. Review the previous output, address the interruption or failure, and finish the original request.',
            )
          else await this.repositories.tasks.start(current.code.repositoryId, run.id)
          await this.patchHandoff(id, {
            kind: 'repository',
            repositoryId: current.code.repositoryId,
            taskId: run.id,
            state: 'running',
          })
        } catch (cause) {
          // A rejected start can be retried without making a second native task.
          await this.patchHandoff(id, {
            kind: 'repository',
            repositoryId: current.code.repositoryId,
            taskId: run.id,
            state: 'failed',
          })
          throw cause
        }
      } else {
        const previous =
          current.handoff?.kind === 'answer' && current.handoff.result !== undefined
            ? { result: current.handoff.result }
            : {}
        await this.patchHandoff(id, { kind: 'answer', state: 'running', ...previous })
        try {
          const prompt = handoffPrompt(current)
          if (new TextEncoder().encode(prompt).length > 4000)
            throw new Error(
              'For a task this long, link a repository or shorten the notes before asking the assistant.',
            )
          const result = await this.executeTask(prompt, includeRevenueCat)
          await this.patchHandoff(id, { kind: 'answer', state: 'completed', result })
        } catch (cause) {
          await this.patchHandoff(id, { kind: 'answer', state: 'failed', ...previous })
          throw cause
        }
      }
    })
  private patchHandoff(id: string, handoff: WorkspaceTask['handoff']) {
    return this.change((tasks) =>
      tasks.map((task) =>
        task.id === id
          ? { ...task, handoff, version: task.version + 1, updatedAt: new Date().toISOString() }
          : task,
      ),
    )
  }
  /** Run status follows native Codex, including when the user leaves Tasks or restarts inlark. */
  reconcile = async () => {
    if (this.locks.has('sync')) return
    this.locks.add('sync')
    try {
      const tasks = await this.storage.list()
      const active = tasks.filter(
        (task) =>
          !task.completedAt &&
          task.handoff &&
          (task.handoff.kind === 'repository' || task.handoff.state === 'running') &&
          !this.locks.has(task.id),
      )
      const ids = [
        ...new Set(
          active.flatMap((task) => (task.handoff?.repositoryId ? [task.handoff.repositoryId] : [])),
        ),
      ]
      const runs = new Map(
        await Promise.all(
          ids.map(
            async (repositoryId) =>
              [repositoryId, await this.repositories.tasks.list(repositoryId)] as const,
          ),
        ),
      )
      await this.change((latest) =>
        latest.map((task) => {
          if (
            this.locks.has(task.id) ||
            !active.some((item) => item.id === task.id && item.version === task.version)
          )
            return task
          const handoff = task.handoff!
          if (handoff.kind === 'answer')
            return {
              ...task,
              handoff: { ...handoff, state: 'interrupted' },
              version: task.version + 1,
            }
          const run = runs.get(handoff.repositoryId!)?.find((run) => run.id === handoff.taskId)
          if (!run || run.state === handoff.state) return task
          return {
            ...task,
            handoff: { ...handoff, state: run.state, result: run.result ?? undefined },
            version: task.version + 1,
            updatedAt: new Date().toISOString(),
          }
        }),
      )
    } finally {
      this.locks.delete('sync')
    }
  }
}
