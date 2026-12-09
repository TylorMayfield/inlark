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
  RepositoryDependencyReport,
  RepositoryTask,
  RepositoryTaskDraft,
  RepositoryTaskImage,
  RepositoryTaskImageInput,
  CheckConfiguration,
  CheckEnvironment,
  CheckRun,
  RepositoryScreens,
  ScreenScan,
  ProbeOptions,
  ProbePlan,
  ProbeRequest,
  RepositoryFlows,
  MaestroEnvironment,
  MaestroDeviceRequest,
  MaestroDeviceOutcome,
  MaestroAppRequest,
  MaestroAppStatus,
} from '@inlark/core'

export interface CloneProgress {
  stage: 'receiving' | 'resolving' | 'checkout' | 'finalizing'
  completed: number
  total: number
  receivedBytes: number
}

export type CloneProgressChannel = (receive: (progress: CloneProgress) => void) => unknown

export type CommitSnapshot = Pick<
  RepositoryCommit,
  'expectedHead' | 'expectedIndex' | 'expectedBranch'
>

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
  generateCommitMessage(repositoryId: string, snapshot: CommitSnapshot): Promise<string>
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
  flows: {
    maestroEnvironment(repositoryId: string): Promise<MaestroEnvironment>
    maestroApps(repositoryId: string, request: MaestroAppRequest): Promise<MaestroAppStatus>
    installMaestroApp(
      repositoryId: string,
      request: MaestroAppRequest,
      onOutput?: (chunk: string) => void,
    ): Promise<MaestroAppStatus | null>
    createMaestroDevice(
      repositoryId: string,
      request: MaestroDeviceRequest,
      onOutput?: (chunk: string) => void,
    ): Promise<MaestroDeviceOutcome>
    runMaestro(
      repositoryId: string,
      request: { flowId: string | null; files: string[]; deviceId: string; timeoutSeconds: number },
    ): Promise<CheckRun>
    list(repositoryId: string): Promise<RepositoryFlows>
    probePlan(repositoryId: string, options: ProbeOptions): Promise<ProbePlan>
    runProbes(repositoryId: string, request: ProbeRequest): Promise<CheckRun>
    video(repositoryId: string, kind: 'flow' | 'exploration', entryId: string): Promise<string>
  }
  checks: {
    evidence(
      repositoryId: string,
      source: 'report' | 'exploration' | 'check',
      entryId: string,
      findingId: string,
      index: number,
    ): Promise<string>
    environment(repositoryId: string): Promise<CheckEnvironment>
    configure(repositoryId: string, configuration: CheckConfiguration): Promise<void>
    runs(repositoryId: string): Promise<CheckRun[]>
    start(repositoryId: string, profileId: string): Promise<CheckRun>
    cancel(repositoryId: string, runId: string): Promise<void>
    scaffold(repositoryId: string): Promise<void>
    screens(repositoryId: string): Promise<RepositoryScreens>
    scan(repositoryId: string): Promise<ScreenScan>
    image(repositoryId: string, screenId: string): Promise<string>
  }
  available: boolean
  connection(): Promise<GitHubConnection | null>
  connect(token: string): Promise<GitHubConnection>
  disconnect(): Promise<void>
  list(page?: number): Promise<RepositoryPage>
  get(reference: RepositoryReference): Promise<Repository>
  open(url: string): Promise<void>
  local: LocalRepositoryServices
  dependencies(repositoryId: string): Promise<RepositoryDependencyReport>
  dependenciesSaved(repositoryId: string): Promise<RepositoryDependencyReport | null>
  tasks: {
    list(repositoryId: string): Promise<RepositoryTask[]>
    create(repositoryId: string, draft: RepositoryTaskDraft): Promise<RepositoryTask>
    start(repositoryId: string, taskId: string, images?: RepositoryTaskImage[]): Promise<void>
    reply(
      repositoryId: string,
      taskId: string,
      message: string,
      images?: RepositoryTaskImage[],
    ): Promise<void>
    attachImage(
      repositoryId: string,
      taskId: string,
      image: RepositoryTaskImageInput,
    ): Promise<RepositoryTaskImage>
    image(repositoryId: string, taskId: string, imageId: string): Promise<string>
  }
  createPullRequest(repositoryId: string, draft: PullRequestDraft): Promise<PullRequestOutcome>
  findPullRequest(
    repositoryId: string,
    head: string,
    base: string,
  ): Promise<RepositoryPullRequest | null>
}
