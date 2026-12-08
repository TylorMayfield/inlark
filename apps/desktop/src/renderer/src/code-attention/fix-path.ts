import type { LocalRepositoryStatus, RepositoryTask } from '@inlark/core'
import { fixIssueTask, type QaIssue } from '../repositories/testing/qa-hub-model'
import { taskUpdatedAt } from '../repositories/task-overview'

/**
 * Fix tasks carry their finding in the title and recorded evidence, so the link survives
 * restarts and reruns without storing anything extra.
 */
export function fixTaskFor(issue: QaIssue, tasks: RepositoryTask[]): RepositoryTask | undefined {
  const title = fixIssueTask(issue).title.trim()
  const field = (name: string, value: unknown) => `"${name}":${JSON.stringify(value)}`
  const maestro = issue.entry.kind === 'check' ? issue.entry.value.maestro : undefined
  // Quotes inside recorded text are escaped, so these only match the evidence's own fields.
  const required = [
    JSON.stringify({ source: issue.source, title: issue.title }).slice(0, -1),
    field('branch', issue.entry.branch),
    ...(issue.file ? [field('file', issue.file)] : []),
    ...(maestro ? [field('flowId', maestro.flowId), field('platform', maestro.platform)] : []),
  ]
  return tasks
    .filter(
      (task) =>
        task.title.trim() === title &&
        required.every((part) => task.prompt.includes(part)) &&
        (issue.file || !task.prompt.includes('"file":"')) &&
        (maestro || !task.prompt.includes('"maestro":{')),
    )
    .sort((a, b) => b.createdAt - a.createdAt)[0]
}

/** The finding was recorded again after its fix task finished. */
export const survivedFix = (issue: QaIssue, task: RepositoryTask) =>
  task.state === 'completed' && issue.entry.updatedAt > taskUpdatedAt(task)

export const unpushed = (status: LocalRepositoryStatus, defaultBranch: string | null) =>
  !!status.branch &&
  !!status.head &&
  ((status.ahead ?? 0) > 0 || (!status.upstream && status.branch !== defaultBranch))

export type ShipStep = 'blocked' | 'stage' | 'commit' | 'push' | 'pull-request' | 'done'

export function shipStep(status: LocalRepositoryStatus, defaultBranch: string | null): ShipStep {
  if (status.operation || !status.branch) return 'blocked'
  if (status.changes.length) return status.changes.some((file) => file.index) ? 'commit' : 'stage'
  if (unpushed(status, defaultBranch)) return 'push'
  return status.branch === defaultBranch ? 'done' : 'pull-request'
}
