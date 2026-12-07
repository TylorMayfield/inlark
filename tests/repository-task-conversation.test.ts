import { describe, expect, it } from 'vitest'
import type { LocalRepositoryStatus, RepositoryTask } from '@inlark/core'
import { taskBlocker, taskEntries } from '../apps/desktop/src/renderer/src/repositories/task-model'
const task: RepositoryTask = {
  id: 'task',
  repositoryId: 'repo',
  title: 'Fix search',
  prompt: 'Keep focus',
  path: '/repo',
  branch: 'feature',
  createdAt: 1,
  state: 'queued',
  result: null,
}
const status: LocalRepositoryStatus = {
  path: '/repo',
  branch: 'feature',
  head: 'abc',
  indexVersion: '1',
  worktreeVersion: '1',
  branches: ['feature'],
  upstream: null,
  ahead: 0,
  behind: 0,
  changes: [],
  operation: null,
  author: null,
  lastCommit: null,
  requiresSigning: false,
}
describe('repository conversations', () => {
  it('preserves legacy instructions and result when opening a saved one-shot task', () => {
    expect(
      taskEntries({ ...task, state: 'completed', result: 'Tests pass' }).map((e) => [
        e.role,
        e.text,
      ]),
    ).toEqual([
      ['user', 'Keep focus'],
      ['assistant', 'Tests pass'],
    ])
    expect(taskEntries({ ...task, state: 'interrupted', result: 'Review changes' })[1]?.role).toBe(
      'system',
    )
  })
  it('allows first runs and follow-ups on existing local changes', () => {
    const dirty = {
      ...status,
      changes: [
        {
          path: 'search.ts',
          oldPath: null,
          relatedPaths: [],
          index: null,
          worktree: 'modified' as const,
        },
      ],
    }
    expect(taskBlocker(task, dirty, false)).toBe('')
    expect(taskBlocker({ ...task, state: 'completed' }, dirty, false)).toBe('')
    expect(taskBlocker({ ...task, state: 'running' }, dirty, true)).toBe('')
    expect(
      taskBlocker({ ...task, state: 'completed' }, { ...dirty, branch: 'other' }, false),
    ).toContain('original folder and branch')
    expect(taskBlocker(task, { ...dirty, path: '/other' }, false)).toContain(
      'original folder and branch',
    )
    expect(taskBlocker(task, { ...dirty, operation: 'merge' }, false)).toContain(
      'Finish the current Git operation',
    )
  })
  it('blocks competing tasks while allowing input to the active conversation', () => {
    expect(taskBlocker(task, status, true)).toContain('Another task')
    expect(taskBlocker({ ...task, state: 'running' }, status, true)).toBe('')
  })
})
