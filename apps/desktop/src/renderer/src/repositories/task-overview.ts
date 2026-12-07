import type { RepositoryTask, RepositoryTaskEntry } from '@inlark/core'

export type TaskFilter = 'all' | 'running' | 'queued' | 'attention' | 'completed'
export const taskFilters: { id: TaskFilter; label: string }[] = [
  { id: 'all', label: 'All tasks' },
  { id: 'running', label: 'In progress' },
  { id: 'queued', label: 'Ready' },
  { id: 'attention', label: 'Needs attention' },
  { id: 'completed', label: 'Completed' },
]

export const taskGroup = (task: RepositoryTask): Exclude<TaskFilter, 'all'> =>
  task.state === 'failed' || task.state === 'interrupted' ? 'attention' : task.state

export function taskUpdatedAt(task: RepositoryTask): number {
  return (task.entries ?? []).reduce(
    (latest, entry) => Math.max(latest, entry.createdAt),
    task.createdAt,
  )
}

export function taskSummary(task: RepositoryTask): string {
  let latest: RepositoryTaskEntry | undefined
  for (const entry of task.entries ?? []) {
    if (entry.text.trim() && (!latest || entry.createdAt >= latest.createdAt)) latest = entry
  }
  return (latest?.text || task.result || task.prompt).replace(/\s+/g, ' ').trim()
}

export const taskHasFollowUp = (task: RepositoryTask) =>
  Boolean(
    task.pendingPrompt?.trim() ||
    task.pendingImages?.length ||
    task.entries?.some((entry) => entry.role === 'user' && entry.state === 'queued'),
  )

/** Status takes priority; recent activity breaks ties without changing the saved selection. */
export function tasksForOverview(
  tasks: RepositoryTask[],
  filter: TaskFilter,
  query: string,
): RepositoryTask[] {
  const search = query.trim().toLocaleLowerCase()
  const rank: Record<RepositoryTask['state'], number> = {
    running: 0,
    failed: 1,
    interrupted: 1,
    queued: 2,
    completed: 3,
  }
  return tasks
    .filter(
      (task) =>
        (filter === 'all' || taskGroup(task) === filter) &&
        (!search ||
          `${task.title} ${task.prompt} ${task.branch ?? ''} ${taskSummary(task)}`
            .toLocaleLowerCase()
            .includes(search)),
    )
    .sort(
      (a, b) =>
        rank[a.state] - rank[b.state] ||
        taskUpdatedAt(b) - taskUpdatedAt(a) ||
        a.id.localeCompare(b.id),
    )
}
