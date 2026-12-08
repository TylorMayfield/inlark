import type { RepositoryTask } from '@inlark/core'
import { checkActive } from '../repositories/testing/model'
import {
  currentEntries,
  currentIssues,
  entryIssues,
  entryNeedsAttention,
  entryState,
  qaEntries,
  type QaApp,
  type QaEntry,
  type QaIssue,
  type QaSnapshot,
} from '../repositories/testing/qa-hub-model'
import { taskUpdatedAt } from '../repositories/task-overview'
import { fixTaskFor, survivedFix, unpushed } from './fix-path'

/** Failed, interrupted and unstarted tasks leave the list after two quiet weeks. */
const staleAfter = 14 * 24 * 60 * 60_000

export type AttentionItem = {
  key: string
  group: 'attention' | 'progress'
  title: string
  label: string
  tone: string
  appId: string
  appName: string
  updatedAt: number | null
} & (
  | { kind: 'finding'; issue: QaIssue; task?: RepositoryTask }
  | { kind: 'run'; entry: QaEntry }
  | { kind: 'task'; task: RepositoryTask }
  /** `lastTask` is context only: nothing records which files a task changed. */
  | { kind: 'changes'; lastTask?: RepositoryTask }
)

export function attentionApps(
  projects: { id: string; name: string; repositories?: QaApp['repository'][] }[],
): QaApp[] {
  return [
    ...new Map(
      projects.flatMap((project) =>
        (project.repositories ?? []).map((repository) => [
          repository.id,
          { repository, projectId: project.id, projectName: project.name },
        ]),
      ),
    ).values(),
  ]
}

function snapshotItems(snapshot: QaSnapshot, now: number): AttentionItem[] {
  const base = { appId: snapshot.app.repository.id, appName: snapshot.app.repository.name }
  const linked = new Set<string>()
  const items: AttentionItem[] = currentIssues(snapshot).map((issue) => {
    const task = fixTaskFor(issue, snapshot.tasks)
    if (task) linked.add(task.id)
    const label = !task
      ? issue.state
      : survivedFix(issue, task)
        ? 'Still failing after fix'
        : {
            queued: 'Fix ready to run',
            running: 'Fixing',
            completed: 'Fix finished',
            failed: 'Fix failed',
            interrupted: 'Fix interrupted',
          }[task.state]
    return {
      ...base,
      kind: 'finding',
      key: issue.key,
      group: task?.state === 'running' ? 'progress' : 'attention',
      title: issue.title,
      label,
      tone: !task || survivedFix(issue, task) ? issue.state : task.state,
      updatedAt: task
        ? Math.max(taskUpdatedAt(task), issue.entry.updatedAt)
        : issue.entry.updatedAt,
      issue,
      task,
    }
  })
  const run = (entry: QaEntry, group: AttentionItem['group']): AttentionItem => ({
    ...base,
    kind: 'run',
    key: entry.key,
    group,
    title: entry.title,
    label: entryState(entry),
    tone: entryState(entry),
    updatedAt: entry.updatedAt,
    entry,
  })
  // Runs with findings are already listed finding by finding.
  for (const entry of currentEntries(snapshot))
    if (
      entryNeedsAttention(entry) &&
      !(entry.kind === 'check' && checkActive(entry.state)) &&
      !entryIssues(entry).some((issue) => issue.state !== 'Rejected')
    )
      items.push(run(entry, 'attention'))
  for (const entry of qaEntries(snapshot))
    if (entry.kind === 'check' && checkActive(entry.state)) items.push(run(entry, 'progress'))

  const status = snapshot.status
  const changes = status?.changes.length ?? 0
  const tasks = [...snapshot.tasks].sort((a, b) => taskUpdatedAt(b) - taskUpdatedAt(a))
  for (const task of tasks) {
    if (linked.has(task.id)) continue
    const updatedAt = taskUpdatedAt(task)
    const recent = now - updatedAt < staleAfter
    const label =
      task.state === 'running'
        ? 'Working'
        : !recent || task.state === 'completed'
          ? null
          : task.state === 'queued'
            ? 'Ready to run'
            : task.state === 'failed'
              ? 'Failed'
              : 'Interrupted'
    if (!label) continue
    items.push({
      ...base,
      kind: 'task',
      key: JSON.stringify([base.appId, 'task', task.id]),
      group: task.state === 'running' ? 'progress' : 'attention',
      title: task.title,
      label,
      tone: task.state,
      updatedAt,
      task,
    })
  }
  const waiting = status ? unpushed(status, snapshot.app.repository.defaultBranch) : false
  if (status && (changes || waiting) && !tasks.some((task) => task.state === 'running'))
    items.push({
      ...base,
      kind: 'changes',
      key: JSON.stringify([base.appId, 'changes']),
      group: 'attention',
      title: changes
        ? `${changes} uncommitted ${changes === 1 ? 'file' : 'files'}`
        : status.ahead
          ? `${status.ahead} ${status.ahead === 1 ? 'commit' : 'commits'} to push`
          : 'Branch not pushed',
      label: status.branch ?? 'Detached HEAD',
      tone: 'changes',
      updatedAt: null,
      lastTask: tasks.find(
        (task) =>
          task.state === 'completed' && task.path === status.path && task.branch === status.branch,
      ),
    })
  return items
}

/** Attention before progress; newest first, with undated working-tree changes last. */
export function attentionItems(snapshots: QaSnapshot[], now = Date.now()): AttentionItem[] {
  return snapshots
    .flatMap((snapshot) => snapshotItems(snapshot, now))
    .sort(
      (a, b) =>
        Number(a.group === 'progress') - Number(b.group === 'progress') ||
        (b.updatedAt ?? 0) - (a.updatedAt ?? 0) ||
        a.key.localeCompare(b.key),
    )
}
