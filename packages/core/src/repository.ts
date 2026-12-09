/** Repository identity stays independent of mail accounts, UI, and native transports. */
export interface RepositoryReference {
  provider: 'github'
  owner: string
  name: string
}

export interface Repository extends RepositoryReference {
  /** The provider's stable ID, represented as text to preserve integer precision. */
  id: string
  description: string | null
  private: boolean
  archived: boolean
  defaultBranch: string | null
}

export interface GitHubConnection {
  id: string
  login: string
  name: string | null
}

export interface RepositoryPage {
  repositories: Repository[]
  nextPage: number | null
}

export type GitChangeKind =
  'added' | 'modified' | 'deleted' | 'renamed' | 'typeChanged' | 'untracked' | 'conflicted'
export interface GitFileChange {
  path: string
  oldPath: string | null
  relatedPaths: string[]
  index: GitChangeKind | null
  worktree: GitChangeKind | null
}

export interface GitAuthor {
  name: string
  email: string
}

export interface LocalRepositoryStatus {
  path: string
  branch: string | null
  head: string | null
  indexVersion: string
  worktreeVersion: string
  branches: string[]
  upstream: string | null
  ahead: number | null
  behind: number | null
  changes: GitFileChange[]
  operation: string | null
  author: GitAuthor | null
  lastCommit: string | null
  requiresSigning: boolean
}

export interface RepositoryDiff {
  path: string
  staged: boolean
  patch: string
  binary: boolean
  truncated: boolean
  images?: RepositoryImageDiff | null
}

export interface RepositoryImageVersion {
  dataUrl: string | null
  bytes: number | null
  message: string | null
}

export interface RepositoryImageDiff {
  before: RepositoryImageVersion | null
  after: RepositoryImageVersion | null
}

export interface RepositoryCommit {
  message: string
  author: GitAuthor
  expectedHead: string | null
  expectedIndex: string
  expectedBranch: string
}

export interface PullRequestDraft {
  title: string
  body: string
  base: string
  head: string
  expectedHead: string
  draft: boolean
}

export interface RepositoryPullRequest {
  number: number
  url: string
  title: string
}

export interface RepositoryDependency {
  manifest: string
  section: string
  name: string
  declared: string
  latest: string | null
  problem: string | null
}

export interface RepositoryDependencyReport {
  checkedAt: number
  manifests: number
  dependencies: RepositoryDependency[]
}

export interface RepositoryTaskImage {
  id: string
  name: string
  mimeType: string
  bytes: number
  source?: string | null
}

export interface RepositoryTaskImageInput {
  name: string
  dataUrl: string
}

export interface RepositoryTaskEntry {
  id: string
  role: 'user' | 'assistant' | 'activity' | 'system'
  text: string
  detail?: string | null
  state?: string | null
  createdAt: number
  images?: RepositoryTaskImage[]
}

export interface RepositoryTask {
  id: string
  repositoryId: string
  title: string
  prompt: string
  path: string
  branch: string | null
  createdAt: number
  state: 'queued' | 'running' | 'completed' | 'failed' | 'interrupted'
  result: string | null
  entries?: RepositoryTaskEntry[]
  sessionId?: string | null
  /** The assistant that ran this task: 'claude' or 'codex'. Absent before a session starts. */
  agent?: 'claude' | 'codex' | null
  pendingPrompt?: string | null
  pendingImages?: RepositoryTaskImage[]
  activeImages?: RepositoryTaskImage[]
}

export interface RepositoryTaskDraft {
  title: string
  prompt: string
  /** Optional UI brief for a generated preset; not sent to the native task API. */
  summary?: string
}

export type PullRequestOutcome =
  | { state: 'created' | 'existing'; pullRequest: RepositoryPullRequest }
  | { state: 'uncertain'; message: string }

const validOwner = (value: string) => /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i.test(value)
const validName = (value: string) =>
  /^[a-z\d._-]{1,100}$/i.test(value) && value !== '.' && value !== '..'

/** Accept a GitHub URL, clone URL, or owner/name; never accept arbitrary fetch targets. */
export function parseRepositoryReference(input: string): RepositoryReference | undefined {
  let value = input.trim()
  if (value.startsWith('git@github.com:')) value = value.slice('git@github.com:'.length)
  else if (/^https:\/\//i.test(value)) {
    try {
      const url = new URL(value)
      if (
        url.hostname.toLowerCase() !== 'github.com' ||
        url.port ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      )
        return undefined
      value = url.pathname.slice(1)
    } catch {
      return undefined
    }
  }
  value = value.replace(/\/$/, '').replace(/\.git$/, '')
  const parts = value.split('/')
  if (parts.length !== 2 || !validOwner(parts[0]!) || !validName(parts[1]!)) return undefined
  return { provider: 'github', owner: parts[0]!, name: parts[1]! }
}

export function repositoryKey(repository: RepositoryReference): string {
  return `${repository.provider}:${repository.owner}/${repository.name}`.toLowerCase()
}

/** Project links and lookups accept identity only, including when chosen from a full repo row. */
export function repositoryReference(repository: RepositoryReference): RepositoryReference {
  return { provider: repository.provider, owner: repository.owner, name: repository.name }
}

export function repositoryWebUrl(repository: RepositoryReference): string {
  return `https://github.com/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}`
}
