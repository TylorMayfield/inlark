import type { GitFileChange, LocalRepositoryStatus } from '@inlark/core'

export interface DiffSelection {
  path: string
  staged: boolean
}

export function repositoryPushBlockReason(
  status: LocalRepositoryStatus,
  busy: boolean,
): string | undefined {
  if (busy) return 'Wait for the current repository operation or Codex task to finish.'
  if (status.operation) return 'Finish the current Git operation before pushing.'
  if (!status.branch) return 'Switch to a local branch before pushing.'
  if (!status.head) return 'Create a commit before pushing.'
  return undefined
}

export function retainDiffSelection(
  changes: GitFileChange[],
  selected: DiffSelection | null,
): DiffSelection | null {
  if (selected) {
    const file = changes.find((file) => file.path === selected.path)
    if (file) {
      if (selected.staged ? file.index : file.worktree) return selected
      if (file.index || file.worktree) return { path: file.path, staged: Boolean(file.index) }
    }
  }
  const first = changes.find((file) => file.worktree) ?? changes.find((file) => file.index)
  return first ? { path: first.path, staged: !first.worktree } : null
}

export function unchangedCommitSnapshot(
  current: LocalRepositoryStatus,
  snapshot: LocalRepositoryStatus,
): boolean {
  return (
    current.head === snapshot.head &&
    current.branch === snapshot.branch &&
    current.indexVersion === snapshot.indexVersion
  )
}

export function diffLineKind(line: string): 'added' | 'removed' | 'hunk' | 'header' | 'context' {
  if (
    line.startsWith('+++') ||
    line.startsWith('---') ||
    line.startsWith('diff ') ||
    line.startsWith('index ')
  )
    return 'header'
  if (line.startsWith('@@')) return 'hunk'
  if (line.startsWith('+')) return 'added'
  if (line.startsWith('-')) return 'removed'
  return 'context'
}
