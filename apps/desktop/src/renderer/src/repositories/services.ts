import type {
  GitHubConnection,
  Repository,
  RepositoryPage,
  LocalRepositoryStatus,
  RepositoryDiff,
  PullRequestOutcome,
  RepositoryPullRequest,
  RepositoryDependencyReport,
  RepositoryTask,
  RepositoryTaskImage,
  CheckEnvironment,
  CheckRun,
  RepositoryScreens,
  ScreenScan,
  ProbeOptions,
  ProbePlan,
  ProbeRequest,
  RepositoryFlows,
} from '@inlark/core'
import type { CloneProgressChannel, RepositoryServices } from './contracts'
import { repositoryReference } from '@inlark/core'

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>

export function createRepositoryServices(
  invoke: Invoke,
  available: boolean,
  progressChannel?: CloneProgressChannel,
  outputChannel?: (receive: (chunk: string) => void) => unknown,
): RepositoryServices {
  return {
    flows: {
      maestroEnvironment: (repositoryId) =>
        invoke<import('@inlark/core').MaestroEnvironment>('repository_maestro_environment', {
          repositoryId,
        }),
      maestroApps: (repositoryId, request) =>
        invoke<import('@inlark/core').MaestroAppStatus>('repository_maestro_apps', {
          repositoryId,
          request,
        }),
      installMaestroApp: async (repositoryId, request, onOutput) => {
        let active = true
        const onOutputChannel = outputChannel?.((chunk) => {
          if (active) onOutput?.(chunk)
        })
        try {
          return await invoke<import('@inlark/core').MaestroAppStatus | null>(
            'repository_maestro_install_app',
            { repositoryId, request, ...(onOutputChannel ? { onOutput: onOutputChannel } : {}) },
          )
        } finally {
          active = false
        }
      },
      createMaestroDevice: async (repositoryId, request, onOutput) => {
        let active = true
        const onOutputChannel = outputChannel?.((chunk) => {
          if (active) onOutput?.(chunk)
        })
        try {
          return await invoke<import('@inlark/core').MaestroDeviceOutcome>(
            'repository_maestro_create_device',
            {
              repositoryId,
              request,
              ...(onOutputChannel ? { onOutput: onOutputChannel } : {}),
            },
          )
        } finally {
          active = false
        }
      },
      runMaestro: (repositoryId, request) =>
        invoke<CheckRun>('repository_maestro_start', { repositoryId, request }),
      probePlan: (repositoryId, options: ProbeOptions) =>
        invoke<ProbePlan>('repository_probe_plan', { repositoryId, options }),
      runProbes: (repositoryId, request: ProbeRequest) =>
        invoke<CheckRun>('repository_probe_start', { repositoryId, request }),
      list: (repositoryId) => invoke<RepositoryFlows>('repository_flows', { repositoryId }),
      video: (repositoryId, kind, entryId) =>
        invoke<string>('repository_flow_video', { repositoryId, kind, entryId }),
    },
    checks: {
      evidence: (repositoryId, source, entryId, findingId, index) =>
        invoke<string>('repository_qa_evidence', {
          repositoryId,
          source,
          entryId,
          findingId,
          index,
        }),
      environment: (repositoryId) =>
        invoke<CheckEnvironment>('repository_check_environment', { repositoryId }),
      configure: (repositoryId, configuration) =>
        invoke<void>('repository_check_configure', { repositoryId, configuration }),
      runs: (repositoryId) => invoke<CheckRun[]>('repository_check_runs', { repositoryId }),
      start: (repositoryId, profileId) =>
        invoke<CheckRun>('repository_check_start', { repositoryId, profileId }),
      cancel: (repositoryId, runId) =>
        invoke<void>('repository_check_cancel', { repositoryId, runId }),
      scaffold: (repositoryId) => invoke<void>('repository_check_scaffold', { repositoryId }),
      screens: (repositoryId) => invoke<RepositoryScreens>('repository_screens', { repositoryId }),
      scan: (repositoryId) => invoke<ScreenScan>('repository_screen_scan', { repositoryId }),
      image: (repositoryId, screenId) =>
        invoke<string>('repository_screen_image', { repositoryId, screenId }),
    },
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
      generateCommitMessage: (repositoryId, snapshot) =>
        invoke<string>('repository_generate_commit_message', { repositoryId, snapshot }),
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
    dependencies: (repositoryId) =>
      invoke<RepositoryDependencyReport>('repository_dependencies', { repositoryId }),
    dependenciesSaved: (repositoryId) =>
      invoke<RepositoryDependencyReport | null>('repository_dependencies_saved', { repositoryId }),
    tasks: {
      list: (repositoryId) => invoke<RepositoryTask[]>('repository_tasks', { repositoryId }),
      create: (repositoryId, draft) =>
        invoke<RepositoryTask>('repository_task_create', {
          repositoryId,
          draft: { title: draft.title, prompt: draft.prompt },
        }),
      start: (repositoryId, taskId, images = []) =>
        invoke<void>('repository_task_start', { repositoryId, taskId, images }),
      reply: (repositoryId, taskId, message, images = []) =>
        invoke<void>('repository_task_reply', { repositoryId, taskId, message, images }),
      attachImage: (repositoryId, taskId, image) =>
        invoke<RepositoryTaskImage>('repository_task_attach_image', {
          repositoryId,
          taskId,
          image,
        }),
      image: (repositoryId, taskId, imageId) =>
        invoke<string>('repository_task_image', { repositoryId, taskId, imageId }),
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
