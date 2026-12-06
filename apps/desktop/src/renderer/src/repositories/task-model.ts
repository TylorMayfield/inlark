import type { LocalRepositoryStatus, RepositoryTask, RepositoryTaskEntry } from '@inlark/core'

export const taskStateLabel = (state: RepositoryTask['state']) =>
  ({
    queued: 'Ready to run',
    running: 'Working',
    completed: 'Finished',
    failed: 'Needs attention',
    interrupted: 'Interrupted',
  })[state]

export function taskEntries(task: RepositoryTask): RepositoryTaskEntry[] {
  if (task.entries?.length) return task.entries
  const entries: RepositoryTaskEntry[] = [
    { id: `${task.id}-prompt`, role: 'user', text: task.prompt, createdAt: task.createdAt },
  ]
  if (task.result)
    entries.push({
      id: `${task.id}-result`,
      role: task.state === 'completed' ? 'assistant' : 'system',
      text: task.result,
      createdAt: task.createdAt,
    })
  return entries
}

export function taskBlocker(
  task: RepositoryTask,
  status: LocalRepositoryStatus,
  running: boolean,
): string {
  if (task.path !== status.path || task.branch !== status.branch)
    return 'Return to this task’s original folder and branch to continue.'
  if (!status.branch || status.operation)
    return 'Finish the current Git operation before continuing.'
  if (task.state === 'queued' && status.changes.length)
    return 'Commit local changes before starting this task.'
  if (running && task.state !== 'running')
    return 'Another task is working. You can continue here when it finishes.'
  return ''
}
