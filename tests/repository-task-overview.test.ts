import { describe, expect, it } from 'vitest'
import type { RepositoryTask } from '@inlark/core'
import {
  taskHasFollowUp,
  taskSummary,
  taskUpdatedAt,
  tasksForOverview,
} from '../apps/desktop/src/renderer/src/repositories/task-overview'
const base: RepositoryTask = {
  id: 'task',
  repositoryId: 'repo',
  title: 'Improve search',
  prompt: 'Keep keyboard focus',
  path: '/repo',
  branch: 'feature/search',
  createdAt: 100,
  state: 'queued',
  result: null,
}
const task = (id: string, state: RepositoryTask['state'], time: number): RepositoryTask => ({
  ...base,
  id,
  state,
  createdAt: time,
})
describe('repository task overview', () => {
  it('puts running and attention tasks first, then ready and completed, with newest activity first', () => {
    const tasks = [
      task('done', 'completed', 900),
      task('ready', 'queued', 800),
      task('failed', 'failed', 200),
      task('running', 'running', 100),
      task('stopped', 'interrupted', 300),
    ]
    const original = [...tasks]
    expect(tasksForOverview(tasks, 'all', '').map((item) => item.id)).toEqual([
      'running',
      'stopped',
      'failed',
      'ready',
      'done',
    ])
    expect(tasks).toEqual(original)
  })
  it('uses the most recent entry for sorting even when saved entries are not chronological', () => {
    const active = {
      ...base,
      entries: [
        { id: 'latest', role: 'assistant' as const, text: 'Result', createdAt: 400 },
        { id: 'earlier', role: 'activity' as const, text: 'Check', createdAt: 200 },
      ],
    }
    expect(taskUpdatedAt(active)).toBe(400)
    expect(taskSummary(active)).toBe('Result')
    expect(tasksForOverview([task('other', 'queued', 300), active], 'all', '')[0]?.id).toBe(base.id)
  })
  it('includes failed and interrupted tasks in needs attention without hiding ready tasks from their filter', () => {
    const tasks = [
      task('failed', 'failed', 1),
      task('stopped', 'interrupted', 2),
      task('ready', 'queued', 3),
    ]
    expect(tasksForOverview(tasks, 'attention', '').map((item) => item.id)).toEqual([
      'stopped',
      'failed',
    ])
    expect(tasksForOverview(tasks, 'queued', '').map((item) => item.id)).toEqual(['ready'])
  })
  it('combines status and search across title, instructions, branch, and latest activity', () => {
    const tasks = [
      {
        ...base,
        state: 'completed' as const,
        entries: [
          { id: 'a', role: 'assistant' as const, text: 'Fixed the query parser', createdAt: 200 },
        ],
      },
    ]
    for (const query of [' SEARCH ', 'KEYBOARD', 'feature/search', 'query parser'])
      expect(tasksForOverview(tasks, 'completed', query)).toHaveLength(1)
    expect(tasksForOverview(tasks, 'running', 'search')).toHaveLength(0)
    expect(tasksForOverview(tasks, 'all', 'unmatched')).toHaveLength(0)
  })
  it('retains legacy prompt and result previews and ignores empty entries', () => {
    expect(taskSummary(base)).toBe('Keep keyboard focus')
    expect(taskSummary({ ...base, result: 'Tests\n  passed' })).toBe('Tests passed')
    expect(
      taskSummary({
        ...base,
        entries: [
          { id: 'a', role: 'assistant', text: 'Updated tests', createdAt: 300 },
          { id: 'b', role: 'activity', text: ' ', createdAt: 400 },
        ],
      }),
    ).toBe('Updated tests')
  })
  it('shows queued follow-ups for text, images, and queued conversation messages', () => {
    expect(taskHasFollowUp(base)).toBe(false)
    expect(taskHasFollowUp({ ...base, pendingPrompt: 'Also add tests' })).toBe(true)
    expect(
      taskHasFollowUp({
        ...base,
        pendingImages: [{ id: 'image', name: 'screen.png', mimeType: 'image/png', bytes: 120 }],
      }),
    ).toBe(true)
    expect(
      taskHasFollowUp({
        ...base,
        entries: [{ id: 'next', role: 'user', text: 'Next turn', state: 'queued', createdAt: 400 }],
      }),
    ).toBe(true)
  })
})
