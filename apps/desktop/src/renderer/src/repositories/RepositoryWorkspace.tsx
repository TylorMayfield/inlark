import type { LocalRepositoryStatus, Repository } from '@inlark/core'
import { IconButton, Modal, Select } from '@inlark/ui'
import { Download, ExternalLink, Folder, GitBranch, Plus, RefreshCw } from '@inlark/ui/icons'
import { useEffect, useRef, useState } from 'react'
import { useRepositoryServices } from './runtime'
import { useLocalRepository } from './useLocalRepository'
import { retainDiffSelection, type DiffSelection } from './worktree-model'
import { repositoryButton } from './presentation'
import { RepositorySetup } from './RepositorySetup'
import { RepositoryFiles } from './RepositoryFiles'
import { RepositoryDiff } from './RepositoryDiff'
import { RepositoryCommitDialog } from './RepositoryCommitDialog'
import { PullRequestDialog } from './PullRequestDialog'
import './repository-workspace.css'

export function RepositoryWorkspace({
  repository,
  close,
}: {
  repository: Repository
  close: () => void
}) {
  const services = useRepositoryServices()
  const controller = useLocalRepository(repository.id)
  const { status, busy, error, feedback, run } = controller
  const [selected, setSelected] = useState<DiffSelection | null>(null)
  const [relocate, setRelocate] = useState(false)
  useEffect(() => {
    if (status === undefined && error) setRelocate(true)
  }, [status, error])
  const [commitSnapshot, setCommitSnapshot] = useState<LocalRepositoryStatus>()
  const [prSnapshot, setPrSnapshot] = useState<LocalRepositoryStatus>()
  const [branchDialog, setBranchDialog] = useState(false)
  const [branchName, setBranchName] = useState('')
  const actionTrigger = useRef<HTMLElement | null>(null)
  const workspacePopup = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (status) setSelected((previous) => retainDiffSelection(status.changes, previous))
  }, [status?.changes])
  function rememberTrigger() {
    actionTrigger.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
  }
  function returnFocus() {
    const trigger = actionTrigger.current
    return trigger?.isConnected && !trigger.matches(':disabled') ? trigger : workspacePopup.current
  }
  const disabled = Boolean(busy)
  const idle = Boolean(status && !status.operation)
  const clean = idle && status!.changes.length === 0
  const staged = status?.changes.filter((file) => file.index).length ?? 0
  const isDefault = status?.branch === repository.defaultBranch
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
      title={`${repository.owner}/${repository.name}`}
      description="Local repository"
      className="repo-workspace"
      popupRef={workspacePopup}
    >
      {status && !relocate ? (
        <>
          <div className="flex flex-wrap items-center gap-2 border-y border-border bg-background/40 px-5 py-3">
            <GitBranch size={15} className="text-muted" aria-hidden />
            <Select
              aria-label="Local branch"
              value={status.branch ?? ''}
              disabled={disabled || !clean}
              className="h-8 max-w-55 bg-raised text-[11px] text-secondary"
              title={
                !clean ? 'Commit local changes before switching branches.' : 'Switch local branch'
              }
              onValueChange={(branch) =>
                void run(
                  'Switching branch…',
                  () => services.local.switchBranch(repository.id, branch),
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
              onClick={() => {
                rememberTrigger()
                setBranchName('')
                setBranchDialog(true)
              }}
            >
              <Plus size={13} aria-hidden />
            </IconButton>
            <span className="mr-auto text-[10px] text-faint">
              {status.head ? status.head.slice(0, 7) : 'No commits yet'}
              {status.upstream && (
                <span className="ml-3">
                  {status.ahead ?? '—'} ahead · {status.behind ?? '—'} behind
                </span>
              )}
            </span>
            <IconButton
              label="Refresh local changes"
              disabled={disabled}
              onClick={() => void controller.refresh()}
            >
              <RefreshCw size={14} aria-hidden />
            </IconButton>
            <button
              type="button"
              className={repositoryButton}
              disabled={disabled}
              onClick={() =>
                void run(
                  'Fetching GitHub updates…',
                  () => services.local.fetch(repository.id),
                  'GitHub references refreshed. Your files are unchanged.',
                )
              }
            >
              Fetch
            </button>
            <button
              type="button"
              className={repositoryButton}
              disabled={disabled || !clean || !status.branch}
              title={
                !clean
                  ? 'Commit your local changes before pulling.'
                  : 'Pull fast-forward updates from GitHub'
              }
              onClick={() =>
                void run(
                  'Pulling updates…',
                  () => services.local.pull(repository.id),
                  'Branch is up to date with GitHub.',
                )
              }
            >
              <Download size={13} aria-hidden /> Pull
            </button>
            <button
              type="button"
              className={repositoryButton}
              disabled={disabled || !clean || !status.head || !status.branch || isDefault}
              title={
                isDefault
                  ? 'Create a working branch before pushing.'
                  : 'Push the current branch without forcing remote changes'
              }
              onClick={() =>
                void run(
                  'Pushing branch…',
                  () => services.local.push(repository.id, status.head!, status.branch!),
                  'Branch upload confirmed on GitHub.',
                )
              }
            >
              Push branch
            </button>
          </div>
          <div className="flex items-center gap-2 border-b border-border px-5 py-2 text-[10px] text-faint">
            <Folder size={12} aria-hidden />
            <span className="min-w-0 flex-1 truncate" title={status.path}>
              {status.path}
            </span>
            <button
              type="button"
              disabled={disabled}
              className={repositoryButton}
              onClick={() => setRelocate(true)}
            >
              Change folder
            </button>
            <button
              type="button"
              className="inline-flex shrink-0 items-center gap-1 rounded px-1 py-1 text-muted hover:text-strong focus-visible:outline-2"
              onClick={() =>
                void services.local
                  .reveal(repository.id)
                  .catch(() => controller.setFeedback('Could not open the repository folder.'))
              }
            >
              Open folder <ExternalLink size={11} aria-hidden />
            </button>
          </div>
          {status.operation && (
            <p role="status" className="border-b border-border px-5 py-3 text-[12px] text-muted">
              {status.operation}
            </p>
          )}
          <div className="repo-worktree-grid">
            <RepositoryFiles
              changes={status.changes}
              selected={selected}
              select={setSelected}
              disabled={disabled || !idle}
              stage={(paths, staged) =>
                void run(
                  staged ? 'Staging files…' : 'Unstaging files…',
                  () => services.local.stage(repository.id, paths, staged, status.indexVersion),
                  staged ? 'Selected files staged.' : 'Selected files unstaged.',
                )
              }
            />
            <RepositoryDiff
              repositoryId={repository.id}
              selected={selected}
              revision={`${status.head}:${status.indexVersion}:${status.worktreeVersion}`}
            />
          </div>
          <div className="flex flex-wrap items-center gap-3 border-t border-border px-5 py-3">
            <div className="mr-auto min-w-0">
              <p className="text-[11px] text-secondary">
                {status.changes.length
                  ? `${status.changes.length} changed ${status.changes.length === 1 ? 'file' : 'files'}`
                  : 'Working tree clean'}
              </p>
              <p className="mt-1 text-[10px] text-faint">
                {status.requiresSigning
                  ? 'Signed commits are configured. Use your Git tools to commit.'
                  : 'Changes on disk are checked automatically.'}
              </p>
            </div>
            <button
              type="button"
              className={repositoryButton}
              disabled={disabled || !idle || !staged || !status.branch || status.requiresSigning}
              onClick={() => {
                rememberTrigger()
                setCommitSnapshot(status)
              }}
            >
              Commit {staged || ''} staged {staged === 1 ? 'file' : 'files'}
            </button>
            <button
              type="button"
              className={
                repositoryButton + ' bg-primary-solid text-white hover:bg-primary-solid/90'
              }
              disabled={disabled || !clean || !status.head || !status.branch || isDefault}
              onClick={() => {
                rememberTrigger()
                setPrSnapshot(status)
              }}
            >
              Create pull request
            </button>
          </div>
        </>
      ) : status === null || relocate || (status === undefined && Boolean(error)) ? (
        <>
          <RepositorySetup
            repository={repository}
            controller={controller}
            attachOnly={relocate || status !== null}
            opened={() => setRelocate(false)}
          />
          {status && (
            <button
              type="button"
              className={repositoryButton + ' mx-6 mb-5'}
              disabled={disabled}
              onClick={() => setRelocate(false)}
            >
              Back to workspace
            </button>
          )}
        </>
      ) : (
        <div className="flex min-h-85 items-center justify-center px-6 text-[12px] text-muted">
          {error ? (
            <button
              type="button"
              className={repositoryButton}
              onClick={() => void controller.refresh()}
            >
              Retry opening repository
            </button>
          ) : (
            'Opening local repository…'
          )}
        </div>
      )}
      <footer
        className="min-h-10 border-t border-border bg-background/30 px-5 py-3 text-[11px] text-muted"
        role={error ? 'alert' : 'status'}
        aria-live="polite"
      >
        {busy ||
          error ||
          feedback ||
          'Local files stay on your device. Publishing is always an explicit action.'}
      </footer>
      {commitSnapshot && status && (
        <RepositoryCommitDialog
          snapshot={commitSnapshot}
          current={status}
          busy={disabled}
          error={error}
          returnFocus={returnFocus}
          close={() => {
            setCommitSnapshot(undefined)
          }}
          commit={(commit) =>
            run(
              'Creating local commit…',
              () => services.local.commit(repository.id, commit),
              'Local commit created. Push the branch when you are ready.',
            )
          }
        />
      )}
      {prSnapshot && status && (
        <PullRequestDialog
          repository={repository}
          snapshot={prSnapshot}
          current={status}
          completed={controller.setFeedback}
          returnFocus={returnFocus}
          close={() => {
            setPrSnapshot(undefined)
          }}
        />
      )}
      {branchDialog && (
        <Modal
          open
          onOpenChange={(open) => {
            if (!open && !disabled) {
              setBranchDialog(false)
            }
          }}
          title="Create working branch"
          description={`Start from ${status?.branch ?? 'the current commit'}. Local changes stay with you.`}
          finalFocus={returnFocus}
        >
          <form
            className="grid gap-4"
            onSubmit={async (event) => {
              event.preventDefault()
              if (
                await run(
                  'Creating branch…',
                  () => services.local.createBranch(repository.id, branchName.trim()),
                  'Working branch created.',
                )
              ) {
                setBranchDialog(false)
              }
            }}
          >
            <label className="grid gap-2 text-[12px] text-secondary">
              Branch name
              <input
                autoFocus
                value={branchName}
                onChange={(event) => setBranchName(event.target.value)}
                className="repo-worktree-input font-mono"
                placeholder="feature/update"
                maxLength={200}
                required
                disabled={disabled}
              />
            </label>
            {error && (
              <p role="alert" className="text-[12px] text-danger">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className={repositoryButton}
                disabled={disabled}
                onClick={() => {
                  setBranchDialog(false)
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className={repositoryButton}
                disabled={disabled || !branchName.trim()}
              >
                {disabled ? 'Creating…' : 'Create branch'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </Modal>
  )
}
