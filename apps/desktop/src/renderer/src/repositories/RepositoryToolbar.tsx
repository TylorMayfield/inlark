import type { LocalRepositoryStatus, Repository } from '@inlark/core'
import { Dropdown, IconButton, MenuItem, Select } from '@inlark/ui'
import {
  ArrowUp,
  ChevronDown,
  Download,
  ExternalLink,
  Folder,
  GitBranch,
  Plus,
  RefreshCw,
} from '@inlark/ui/icons'
import { useRepositoryServices } from './runtime'
import './repository-toolbar.css'

export function RepositoryToolbar({
  repository,
  status,
  disabled,
  run,
  refresh,
  createBranch,
  changeFolder,
  feedback,
}: {
  repository: Repository
  status: LocalRepositoryStatus
  disabled: boolean
  run: (
    label: string,
    operation: () => Promise<LocalRepositoryStatus>,
    message: string,
  ) => Promise<boolean>
  refresh: () => Promise<void>
  createBranch: () => void
  changeFolder: () => void
  feedback: (message: string) => void
}) {
  const { local } = useRepositoryServices()
  const idle = !status.operation
  const clean = idle && status.changes.length === 0
  const isDefault = status.branch === repository.defaultBranch
  return (
    <div className="repo-toolbar">
      <div className="repo-toolbar-branch">
        <GitBranch size={14} className="text-muted" aria-hidden />
        <Select
          aria-label="Local branch"
          value={status.branch ?? ''}
          disabled={disabled || !clean}
          className="h-8 min-w-0 max-w-55 bg-raised text-[11px] text-secondary"
          title={!clean ? 'Commit local changes before switching branches.' : 'Switch local branch'}
          onValueChange={(branch) =>
            void run(
              'Switching branch…',
              () => local.switchBranch(repository.id, branch),
              'Local branch switched.',
            )
          }
          options={[
            ...(!status.branch ? [{ value: '', label: 'Detached HEAD', disabled: true }] : []),
            ...status.branches.map((branch) => ({ value: branch, label: branch })),
          ]}
        />
        <IconButton
          label="Create branch"
          disabled={disabled || !idle || !status.head}
          onClick={createBranch}
        >
          <Plus size={13} aria-hidden />
        </IconButton>
        <span className="repo-toolbar-status">
          {status.upstream
            ? `${status.ahead ?? '—'} ahead · ${status.behind ?? '—'} behind`
            : status.head
              ? status.head.slice(0, 7)
              : 'No commits yet'}
        </span>
      </div>
      <div className="repo-toolbar-actions">
        <div className="repo-toolbar-sync" role="group" aria-label="Sync with GitHub">
          <button
            type="button"
            disabled={disabled}
            title="Fetch remote branches without changing your files"
            onClick={() =>
              void run(
                'Fetching GitHub updates…',
                () => local.fetch(repository.id),
                'GitHub references refreshed. Your files are unchanged.',
              )
            }
          >
            Fetch
          </button>
          <button
            type="button"
            disabled={disabled || !clean || !status.branch}
            title={
              !clean
                ? 'Commit your local changes before pulling.'
                : 'Pull fast-forward updates from GitHub'
            }
            onClick={() =>
              void run(
                'Pulling updates…',
                () => local.pull(repository.id),
                'Branch is up to date with GitHub.',
              )
            }
          >
            <Download size={13} aria-hidden /> Pull
          </button>
          <button
            type="button"
            className="repo-toolbar-push"
            disabled={disabled || !clean || !status.head || !status.branch || isDefault}
            title={
              isDefault
                ? 'Create a working branch before pushing.'
                : !clean
                  ? 'Commit your local changes before pushing.'
                  : 'Push the current branch without forcing remote changes'
            }
            onClick={() =>
              void run(
                'Pushing branch…',
                () => local.push(repository.id, status.head!, status.branch!),
                'Branch upload confirmed on GitHub.',
              )
            }
          >
            <ArrowUp size={13} aria-hidden /> Push
            {!!status.ahead && <span className="repo-toolbar-count">{status.ahead}</span>}
          </button>
        </div>
        <div className="repo-toolbar-utilities" role="group" aria-label="Local repository">
          <IconButton
            label="Refresh local changes"
            disabled={disabled}
            onClick={() => void refresh()}
          >
            <RefreshCw size={14} aria-hidden />
          </IconButton>
          <Dropdown
            trigger={
              <button
                type="button"
                className="repo-toolbar-folder"
                aria-label="Repository folder options"
                title={status.path}
              >
                <Folder size={14} aria-hidden />
                <span>Folder</span>
                <ChevronDown size={11} aria-hidden />
              </button>
            }
          >
            <div className="repo-toolbar-path" title={status.path}>
              {status.path}
            </div>
            <MenuItem
              onClick={() =>
                void local
                  .reveal(repository.id)
                  .catch(() => feedback('Could not open the repository folder.'))
              }
            >
              <ExternalLink size={14} aria-hidden /> Open folder
            </MenuItem>
            <MenuItem disabled={disabled} onClick={changeFolder}>
              <Folder size={14} aria-hidden /> Change folder…
            </MenuItem>
          </Dropdown>
        </div>
      </div>
    </div>
  )
}
