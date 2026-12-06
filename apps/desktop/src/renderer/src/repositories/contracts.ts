import type {
  GitHubConnection,
  Repository,
  RepositoryPage,
  RepositoryReference,
  LocalRepositoryStatus,
  RepositoryDiff,
  RepositoryCommit,
  PullRequestDraft,
  PullRequestOutcome,
  RepositoryPullRequest,
} from '@inlark/core'

export interface CloneProgress {
  stage: 'receiving' | 'resolving' | 'checkout' | 'finalizing'
  completed: number
  total: number
  receivedBytes: number
}

export type CloneProgressChannel = (receive: (progress: CloneProgress) => void) => unknown

export interface LocalRepositoryServices {
  chooseFolder(): Promise<string | null>
  status(repositoryId: string): Promise<LocalRepositoryStatus | null>
  clone(
    repository: Repository,
    parent: string,
    onProgress?: (progress: CloneProgress) => void,
  ): Promise<LocalRepositoryStatus>
  attach(repository: Repository, path: string): Promise<LocalRepositoryStatus>
  diff(repositoryId: string, path: string, staged: boolean): Promise<RepositoryDiff>
  stage(
    repositoryId: string,
    paths: string[],
    staged: boolean,
    expectedIndex: string,
  ): Promise<LocalRepositoryStatus>
  commit(repositoryId: string, commit: RepositoryCommit): Promise<LocalRepositoryStatus>
  createBranch(repositoryId: string, name: string): Promise<LocalRepositoryStatus>
  switchBranch(repositoryId: string, name: string): Promise<LocalRepositoryStatus>
  fetch(repositoryId: string): Promise<LocalRepositoryStatus>
  pull(repositoryId: string): Promise<LocalRepositoryStatus>
  push(
    repositoryId: string,
    expectedHead: string,
    expectedBranch: string,
  ): Promise<LocalRepositoryStatus>
  reveal(repositoryId: string): Promise<void>
}

/** Credentials remain native. Local changes and remote publishing have explicit operations. */
export interface RepositoryServices {
  available: boolean
  connection(): Promise<GitHubConnection | null>
  connect(token: string): Promise<GitHubConnection>
  disconnect(): Promise<void>
  list(page?: number): Promise<RepositoryPage>
  get(reference: RepositoryReference): Promise<Repository>
  open(url: string): Promise<void>
  local: LocalRepositoryServices
  createPullRequest(repositoryId: string, draft: PullRequestDraft): Promise<PullRequestOutcome>
  findPullRequest(
    repositoryId: string,
    head: string,
    base: string,
  ): Promise<RepositoryPullRequest | null>
}
