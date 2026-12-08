import { describe, expect, it } from 'vitest'
import type { LocalRepositoryStatus, RepositoryTask } from '@inlark/core'
import {
  attentionApps,
  attentionItems,
} from '../apps/desktop/src/renderer/src/code-attention/attention-model'
import { fixTaskFor, shipStep } from '../apps/desktop/src/renderer/src/code-attention/fix-path'
import {
  fixIssueTask,
  type QaIssue,
} from '../apps/desktop/src/renderer/src/repositories/testing/qa-hub-model'
import type { QaSnapshot } from '../apps/desktop/src/renderer/src/repositories/testing/qa-hub-model'

const now = 2_000_000_000_000
const status = (changes = 0): LocalRepositoryStatus => ({
  path: '/fixture',
  branch: 'main',
  head: 'abc',
  indexVersion: 'i',
  worktreeVersion: 'w',
  branches: ['main'],
  upstream: null,
  ahead: 0,
  behind: 0,
  changes: Array.from({ length: changes }, (_, index) => ({
    path: `file-${index}`,
    oldPath: null,
    relatedPaths: [],
    index: null,
    worktree: 'modified' as const,
  })),
  operation: null,
  author: null,
  lastCommit: null,
  requiresSigning: false,
})
const repository = {
  id: 'repo',
  provider: 'github' as const,
  owner: 'owner',
  name: 'app',
  defaultBranch: 'main',
  private: true,
  description: '',
}
const task = (id: string, state: RepositoryTask['state'], age = 0): RepositoryTask => ({
  id,
  repositoryId: 'repo',
  title: id,
  prompt: 'Prompt',
  path: '/fixture',
  branch: 'main',
  createdAt: now - age,
  state,
  result: null,
})
const snapshot = (tasks: RepositoryTask[], changes = 0): QaSnapshot => ({
  app: { projectId: 'project', projectName: 'Project', repository },
  status: status(changes),
  runs: [],
  screens: [],
  tasks,
  errors: [],
  loading: false,
})
const rows = (value: QaSnapshot) =>
  attentionItems([value], now).map((item) => [item.title, item.label, item.group])

describe('Code needs attention', () => {
  it('lists actionable tasks first and running work last', () => {
    expect(
      rows(
        snapshot([
          task('working', 'running'),
          task('broke', 'failed', 10),
          task('done', 'completed'),
        ]),
      ),
    ).toEqual([
      ['broke', 'Failed', 'attention'],
      ['working', 'Working', 'progress'],
    ])
  })

  it('drops quiet tasks after two weeks', () => {
    const old = 15 * 24 * 60 * 60_000
    expect(rows(snapshot([task('a', 'failed', old), task('b', 'queued', old)]))).toEqual([])
  })

  it('never claims a finished task made the uncommitted changes', () => {
    const value = snapshot([task('older', 'completed', 10), task('newer', 'completed')], 2)
    expect(rows(value)).toEqual([['2 uncommitted files', 'main', 'attention']])
    expect(attentionItems([value], now)[0]).toMatchObject({ lastTask: { id: 'newer' } })
  })

  it('lists uncommitted work that no task accounts for', () => {
    expect(rows(snapshot([], 1))).toEqual([['1 uncommitted file', 'main', 'attention']])
  })

  it('lists a repository once even when two projects link it', () => {
    expect(
      attentionApps([
        { id: 'one', name: 'One', repositories: [repository] },
        { id: 'two', name: 'Two', repositories: [repository] },
      ]),
    ).toHaveLength(1)
  })
})

describe('Code fix path', () => {
  const issue = (file: string, runId = 'one') =>
    ({
      key: runId,
      title: 'Focus is lost',
      detail: 'Detail',
      source: 'React Doctor',
      state: 'Failed',
      severity: null,
      file,
      evidence: [],
      entry: { kind: 'check', value: {}, branch: 'main', commit: runId, updatedAt: now },
    }) as unknown as QaIssue
  const fix = (value: QaIssue): RepositoryTask => ({
    ...task('fix', 'completed'),
    ...fixIssueTask(value),
  })

  it('keeps a finding linked to its fix task across reruns, but not across files', () => {
    const tasks = [fix(issue('a.ts'))]
    expect(fixTaskFor(issue('a.ts', 'two'), tasks)?.id).toBe('fix')
    expect(fixTaskFor(issue('b.ts'), tasks)).toBeUndefined()
  })

  it('does not share a fix between branches', () => {
    const first = issue('a.ts')
    const other = { ...first, entry: { ...first.entry, branch: 'release' } } as QaIssue
    expect(fixTaskFor(other, [fix(first)])).toBeUndefined()
  })

  it('walks from staging to a pull request', () => {
    const feature = { ...status(), branch: 'fix/focus' }
    expect(shipStep(status(1), 'main')).toBe('stage')
    expect(shipStep(feature, 'main')).toBe('push')
    expect(shipStep({ ...feature, upstream: 'origin/fix/focus' }, 'main')).toBe('pull-request')
    expect(shipStep(status(), 'main')).toBe('done')
  })
})
