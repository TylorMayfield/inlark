import { describe, expect, it, vi } from 'vitest'
import type { LocalRepositoryStatus } from '@inlark/core'
import {
  diffLineKind,
  repositoryPushBlockReason,
  retainDiffSelection,
  unchangedCommitSnapshot,
} from '../apps/desktop/src/renderer/src/repositories/worktree-model'
import { createRepositoryServices } from '../apps/desktop/src/renderer/src/repositories/services'
import type { CloneProgress } from '../apps/desktop/src/renderer/src/repositories/contracts'

const status: LocalRepositoryStatus = {
  path: '/work/repo',
  branch: 'feature/update',
  head: '1'.repeat(40),
  indexVersion: 'index-one',
  worktreeVersion: 'files-one',
  branches: ['main', 'feature/update'],
  upstream: 'inlark/feature/update',
  ahead: 1,
  behind: 0,
  changes: [],
  operation: null,
  author: { name: 'Example', email: 'example@example.test' },
  lastCommit: 'Update',
  requiresSigning: false,
}

describe('local repository interaction model', () => {
  it('allows pushing existing commits on main with staged, unstaged and untracked changes', () => {
    expect(
      repositoryPushBlockReason({ ...status, branch: 'main', ahead: 3 }, false),
    ).toBeUndefined()
    for (const change of [
      { index: 'modified' as const, worktree: null },
      { index: null, worktree: 'modified' as const },
      { index: null, worktree: 'untracked' as const },
    ])
      expect(
        repositoryPushBlockReason(
          {
            ...status,
            branch: 'main',
            ahead: 3,
            changes: [{ path: 'README.md', oldPath: null, relatedPaths: [], ...change }],
          },
          false,
        ),
      ).toBeUndefined()
  })

  it('explains push blockers for active work, Git operations, detached HEAD and missing commits', () => {
    expect(repositoryPushBlockReason(status, true)).toContain('operation or Codex task')
    expect(
      repositoryPushBlockReason({ ...status, operation: 'Merge in progress' }, false),
    ).toContain('Git operation')
    expect(repositoryPushBlockReason({ ...status, branch: null }, false)).toContain('local branch')
    expect(repositoryPushBlockReason({ ...status, head: null }, false)).toContain('Create a commit')
  })

  it('keeps the selected file visible when staging moves its diff between groups', () => {
    const selection = { path: 'src/app.ts', staged: false }
    const staged = [
      {
        path: 'src/app.ts',
        oldPath: null,
        relatedPaths: [],
        index: 'modified' as const,
        worktree: null,
      },
    ]
    expect(retainDiffSelection(staged, selection)).toEqual({ path: 'src/app.ts', staged: true })
    expect(retainDiffSelection([{ ...staged[0]!, worktree: 'modified' }], selection)).toBe(
      selection,
    )
    expect(retainDiffSelection([], selection)).toBeNull()
    expect(
      retainDiffSelection(
        [{ path: 'other.ts', oldPath: null, relatedPaths: [], index: null, worktree: 'untracked' }],
        selection,
      ),
    ).toEqual({ path: 'other.ts', staged: false })
  })

  it('rejects commits after staging, HEAD or branch changes while preserving unrelated working edits', () => {
    expect(unchangedCommitSnapshot(status, status)).toBe(true)
    for (const changed of [
      { indexVersion: 'changed' },
      { head: '2'.repeat(40) },
      { branch: 'other' },
    ])
      expect(unchangedCommitSnapshot({ ...status, ...changed }, status)).toBe(false)
    expect(
      unchangedCommitSnapshot({ ...status, worktreeVersion: 'new-unstaged-edits' }, status),
    ).toBe(true)
  })

  it('distinguishes diff headers from actual additions and removals', () => {
    expect(diffLineKind('+++ b/app.ts')).toBe('header')
    expect(diffLineKind('--- a/app.ts')).toBe('header')
    expect(diffLineKind('+return updated')).toBe('added')
    expect(diffLineKind('-return previous')).toBe('removed')
    expect(diffLineKind('@@ -1,2 +1,2 @@')).toBe('hunk')
    expect(diffLineKind(' unchanged')).toBe('context')
  })
})

describe('local repository service boundary', () => {
  it('generates a message for the reviewed staging snapshot without committing', async () => {
    const invoke = vi.fn(async <T>() => 'Describe staged changes' as T)
    const snapshot = {
      expectedHead: status.head,
      expectedIndex: status.indexVersion,
      expectedBranch: status.branch!,
    }
    const services = createRepositoryServices(invoke, true)
    await expect(services.local.generateCommitMessage('1234', snapshot)).resolves.toBe(
      'Describe staged changes',
    )
    expect(invoke).toHaveBeenCalledExactlyOnceWith('repository_generate_commit_message', {
      repositoryId: '1234',
      snapshot,
    })
  })

  it('supplies the native progress channel even without a progress observer', async () => {
    const repository = {
      provider: 'github' as const,
      id: '1234',
      owner: 'owner',
      name: 'repo',
      private: false,
      archived: false,
      description: null,
      defaultBranch: 'main',
    }
    const channel = { id: 'clone-only' }
    const invoke = vi.fn(async <T>() => status as T)
    const createChannel = vi.fn(() => channel)
    await createRepositoryServices(invoke, true, createChannel).local.clone(repository, '/work')
    expect(createChannel).toHaveBeenCalledTimes(1)
    expect(invoke).toHaveBeenCalledExactlyOnceWith('repository_clone', {
      repository,
      parent: '/work',
      onProgress: channel,
    })
  })

  it.each([false, true])(
    'streams clone progress and ignores late events after settling (failure: %s)',
    async (failure) => {
      const repository = {
        provider: 'github' as const,
        id: '1234',
        owner: 'owner',
        name: 'repo',
        private: false,
        archived: false,
        description: null,
        defaultBranch: 'main',
      }
      let receive!: (progress: CloneProgress) => void
      const progress = {
        stage: 'receiving' as const,
        completed: 60,
        total: 100,
        receivedBytes: 4096,
      }
      const channel = { id: 'clone-only' }
      const onProgress = vi.fn()
      const invoke = vi.fn(async <T>() => {
        receive(progress)
        if (failure) throw new Error('Clone failed')
        return status as T
      })
      const services = createRepositoryServices(invoke, true, (callback) => {
        receive = callback
        return channel
      })
      const result = services.local.clone(repository, '/work', onProgress)
      if (failure) await expect(result).rejects.toThrow('Clone failed')
      else await expect(result).resolves.toBe(status)
      expect(onProgress).toHaveBeenCalledExactlyOnceWith(progress)
      expect(invoke).toHaveBeenCalledExactlyOnceWith('repository_clone', {
        repository,
        parent: '/work',
        onProgress: channel,
      })
      receive({ ...progress, completed: 100 })
      expect(onProgress).toHaveBeenCalledTimes(1)
    },
  )

  it('passes typed snapshots, file selections and publishing intent through injected IPC', async () => {
    const invoke = vi.fn(async <T>() => status as T)
    const services = createRepositoryServices(invoke, true)
    await services.local.status('1234')
    await services.local.diff('1234', 'src/[route].tsx', false)
    await services.local.stage('1234', ['src/[route].tsx'], true, status.indexVersion)
    await services.local.commit('1234', {
      message: 'Review\n\nliteral `code`',
      author: status.author!,
      expectedHead: status.head,
      expectedIndex: status.indexVersion,
      expectedBranch: status.branch!,
    })
    await services.local.pull('1234')
    await services.local.push('1234', status.head!, status.branch!)
    const draft = {
      title: 'Update',
      body: 'Description',
      head: status.branch!,
      base: 'main',
      expectedHead: status.head!,
      draft: true,
    }
    await services.createPullRequest('1234', draft)
    expect(invoke.mock.calls).toEqual([
      ['repository_local_status', { repositoryId: '1234' }],
      ['repository_diff', { repositoryId: '1234', path: 'src/[route].tsx', staged: false }],
      [
        'repository_stage',
        {
          repositoryId: '1234',
          paths: ['src/[route].tsx'],
          staged: true,
          expectedIndex: status.indexVersion,
        },
      ],
      [
        'repository_commit',
        {
          repositoryId: '1234',
          commit: {
            message: 'Review\n\nliteral `code`',
            author: status.author,
            expectedHead: status.head,
            expectedIndex: status.indexVersion,
            expectedBranch: status.branch!,
          },
        },
      ],
      ['repository_pull', { repositoryId: '1234' }],
      [
        'repository_push',
        { repositoryId: '1234', expectedHead: status.head, expectedBranch: status.branch },
      ],
      ['repository_create_pull_request', { repositoryId: '1234', draft }],
    ])
  })
})
