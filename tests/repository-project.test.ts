import { describe, expect, it, vi } from 'vitest'
import type { RepositoryDependency } from '@inlark/core'
import {
  dependencyChange,
  dependencyKey,
  dependencyUpdateTask,
} from '../apps/desktop/src/renderer/src/repositories/dependency-model'
import { createRepositoryServices } from '../apps/desktop/src/renderer/src/repositories/services'
const row: RepositoryDependency = {
  manifest: 'apps/web/package.json',
  section: 'dependencies',
  name: 'react',
  declared: '^18.2.0',
  latest: '19.1.0',
  problem: null,
}
describe('dependency release comparisons', () => {
  it.each([
    ['^18.2.0', '19.1.0', 'major'],
    ['~18.2.0', '18.3.0', 'minor'],
    ['18.2.0', '18.2.1', 'patch'],
    ['^19.1.0', '19.1.0', 'current'],
    ['20.0.0', '19.1.0', 'current'],
    ['>=18 <20', '19.1.0', 'review'],
    ['19.0.0-rc.1', '19.0.0', 'review'],
  ])('compares declared %s with release %s', (declared, latest, expected) =>
    expect(dependencyChange({ ...row, declared, latest })).toBe(expected),
  )
  it('does not offer unavailable or local packages as updates', () => {
    expect(dependencyChange({ ...row, latest: null, problem: 'Workspace reference' })).toBe(
      'unavailable',
    )
    expect(() => dependencyUpdateTask([{ ...row, latest: null }])).toThrow()
  })
  it('keeps declarations distinct across workspaces and sections', () => {
    expect(dependencyKey(row)).not.toBe(dependencyKey({ ...row, section: 'peerDependencies' }))
    expect(dependencyKey(row)).not.toBe(dependencyKey({ ...row, manifest: 'package.json' }))
    const task = dependencyUpdateTask([row, { ...row, manifest: 'package.json' }])
    expect(task.title).toBe('Update 2 dependencies')
    expect(task.prompt).toContain('apps/web/package.json')
    expect(task.prompt).toContain('"target": "19.1.0"')
    expect(task.prompt).toContain('lockfile')
    expect(task.prompt).toContain('uncommitted')
  })
})
describe('repository project transport', () => {
  it('uses repository identity for checks and task creation and execution', async () => {
    const invoke = vi.fn(async <T>() => undefined as T)
    const services = createRepositoryServices(invoke, true)
    const draft = { title: 'Fix the tests', prompt: 'Fix failing tests' }
    await services.dependencies('123')
    await services.dependenciesSaved('123')
    await services.tasks.list('123')
    await services.tasks.create('123', draft)
    await services.tasks.start('123', 'task-1')
    await services.tasks.reply('123', 'task-1', 'Please also check keyboard focus')
    expect(invoke.mock.calls).toEqual([
      ['repository_dependencies', { repositoryId: '123' }],
      ['repository_dependencies_saved', { repositoryId: '123' }],
      ['repository_tasks', { repositoryId: '123' }],
      ['repository_task_create', { repositoryId: '123', draft }],
      ['repository_task_start', { repositoryId: '123', taskId: 'task-1', images: [] }],
      [
        'repository_task_reply',
        {
          repositoryId: '123',
          taskId: 'task-1',
          message: 'Please also check keyboard focus',
          images: [],
        },
      ],
    ])
  })
})
