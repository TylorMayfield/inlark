import type {
  GitHubConnection,
  Repository,
  RepositoryPage,
  LocalRepositoryStatus,
  RepositoryDiff,
  PullRequestOutcome,
  RepositoryPullRequest,
} from '@inlark/core'
import type { CloneProgressChannel, RepositoryServices } from './contracts'
import { repositoryReference } from '@inlark/core'

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>

export function createRepositoryServices(
  invoke: Invoke,
  available: boolean,
  progressChannel?: CloneProgressChannel,
): RepositoryServices {
  return {
    available,
    connection: () => invoke<GitHubConnection | null>('github_connection'),
    connect: (token) => invoke<GitHubConnection>('github_connect', { token }),
    disconnect: () => invoke<void>('github_disconnect'),
    list: (page = 1) => invoke<RepositoryPage>('github_repositories', { page }),
    get: (reference) =>
      invoke<Repository>('github_repository', { reference: repositoryReference(reference) }),
    open: (url) => invoke<void>('open_mail_link', { url }),
    local: {
      chooseFolder: () => invoke<string | null>('repository_choose_folder'),
      status: (repositoryId) =>
        invoke<LocalRepositoryStatus | null>('repository_local_status', { repositoryId }),
      clone: async (repository, parent, onProgress) => {
        let active = true
        const onProgressChannel = progressChannel?.((progress) => {
          if (active) onProgress?.(progress)
        })
        try {
          return await invoke<LocalRepositoryStatus>('repository_clone', {
            repository,
            parent,
            ...(onProgressChannel ? { onProgress: onProgressChannel } : {}),
          })
        } finally {
          active = false
        }
      },
      attach: (repository, path) =>
        invoke<LocalRepositoryStatus>('repository_attach', { repository, path }),
      diff: (repositoryId, path, staged) =>
        invoke<RepositoryDiff>('repository_diff', { repositoryId, path, staged }),
      stage: (repositoryId, paths, staged, expectedIndex) =>
        invoke<LocalRepositoryStatus>('repository_stage', {
          repositoryId,
          paths,
          staged,
          expectedIndex,
        }),
      commit: (repositoryId, commit) =>
        invoke<LocalRepositoryStatus>('repository_commit', { repositoryId, commit }),
      createBranch: (repositoryId, name) =>
        invoke<LocalRepositoryStatus>('repository_create_branch', { repositoryId, name }),
      switchBranch: (repositoryId, name) =>
        invoke<LocalRepositoryStatus>('repository_switch_branch', { repositoryId, name }),
      fetch: (repositoryId) => invoke<LocalRepositoryStatus>('repository_fetch', { repositoryId }),
      pull: (repositoryId) => invoke<LocalRepositoryStatus>('repository_pull', { repositoryId }),
      push: (repositoryId, expectedHead, expectedBranch) =>
        invoke<LocalRepositoryStatus>('repository_push', {
          repositoryId,
          expectedHead,
          expectedBranch,
        }),
      reveal: (repositoryId) => invoke<void>('repository_reveal', { repositoryId }),
    },
    createPullRequest: (repositoryId, draft) =>
      invoke<PullRequestOutcome>('repository_create_pull_request', { repositoryId, draft }),
    findPullRequest: (repositoryId, head, base) =>
      invoke<RepositoryPullRequest | null>('repository_find_pull_request', {
        repositoryId,
        head,
        base,
      }),
  }
}
