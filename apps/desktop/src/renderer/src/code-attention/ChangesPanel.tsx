import { useEffect, useRef, useState } from 'react'
import type { LocalRepositoryStatus, Repository } from '@inlark/core'
import { useRepositoryServices } from '../repositories/runtime'
import { useLocalRepository } from '../repositories/useLocalRepository'
import { RepositoryFiles } from '../repositories/RepositoryFiles'
import { RepositoryDiff } from '../repositories/RepositoryDiff'
import { RepositoryCommitDialog } from '../repositories/RepositoryCommitDialog'
import { PullRequestDialog } from '../repositories/PullRequestDialog'
import { repositoryButton } from '../repositories/presentation'
import {
  repositoryPushBlockReason,
  retainDiffSelection,
  type DiffSelection,
} from '../repositories/worktree-model'
import { shipStep, unpushed } from './fix-path'
import '../repositories/repository-workspace.css'

const primary = repositoryButton + ' bg-primary-solid text-white hover:bg-primary-solid/90'

/** Review, commit, push and open a pull request without leaving the list. */
export function ChangesPanel({
  repository,
  working,
}: {
  repository: Repository
  /** A Codex task is still writing to this checkout. */
  working: boolean
}) {
  const services = useRepositoryServices()
  const controller = useLocalRepository(repository.id)
  const { status, busy, error, feedback, run } = controller
  const [selected, setSelected] = useState<DiffSelection | null>(null)
  const [commit, setCommit] = useState<LocalRepositoryStatus>()
  const [request, setRequest] = useState<LocalRepositoryStatus>()
  const [branch, setBranch] = useState<string | null>(null)
  const trigger = useRef<HTMLElement | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (status) setSelected((previous) => retainDiffSelection(status.changes, previous))
  }, [status?.changes])
  function remember() {
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
  }
  const returnFocus = () =>
    trigger.current?.isConnected && !trigger.current.matches(':disabled')
      ? trigger.current
      : panel.current
  if (!status)
    return (
      <p className="code-attention-note" role="status">
        {error || (status === null ? 'No local checkout is linked.' : 'Reading changes…')}
      </p>
    )
  const step = shipStep(status, repository.defaultBranch)
  const disabled = !!busy || working
  const staged = status.changes.filter((file) => file.index).length
  const onDefault = status.branch === repository.defaultBranch
  const pushBlock = repositoryPushBlockReason(status, disabled)
  const hint = working
    ? 'Codex is still working. Wait for it to finish before committing.'
    : status.requiresSigning && status.changes.length
      ? 'Signed commits are configured. Use your Git tools to commit.'
      : {
          blocked: status.operation ?? 'Check out a branch to continue.',
          stage: 'Stage the files you want to commit.',
          commit: 'Review the staged files, then commit.',
          push: 'Push the branch to GitHub.',
          'pull-request': 'Everything is pushed.',
          done: 'Nothing left to commit or push.',
        }[step]
  return (
    <div ref={panel} tabIndex={-1} className="code-attention-changes">
      <p className="code-attention-note">
        {status.branch ?? 'Detached HEAD'}
        {status.changes.length > 0 && ' · everything uncommitted in this checkout'}
      </p>
      {status.changes.length > 0 && (
        <div className="code-attention-diff">
          <RepositoryFiles
            changes={status.changes}
            selected={selected}
            select={setSelected}
            disabled={disabled || !!status.operation}
            stage={(paths, value) =>
              void run(
                value ? 'Staging files…' : 'Unstaging files…',
                () => services.local.stage(repository.id, paths, value, status.indexVersion),
                value ? 'Selected files staged.' : 'Selected files unstaged.',
              )
            }
          />
          <RepositoryDiff
            repositoryId={repository.id}
            selected={selected}
            revision={`${status.head}:${status.indexVersion}:${status.worktreeVersion}`}
          />
        </div>
      )}
      <footer className="code-attention-ship">
        <p role={error ? 'alert' : 'status'}>{busy || error || feedback || hint}</p>
        {onDefault && status.changes.length > 0 && branch === null && (
          <button
            type="button"
            className={repositoryButton}
            disabled={disabled}
            onClick={() => setBranch('')}
          >
            New branch
          </button>
        )}
        {branch !== null && (
          <form
            onSubmit={async (event) => {
              event.preventDefault()
              const created = await run(
                'Creating branch…',
                () => services.local.createBranch(repository.id, branch.trim()),
                'Working branch created.',
              )
              if (created) setBranch(null)
            }}
          >
            <input
              autoFocus
              aria-label="Branch name"
              placeholder="fix/name"
              className="repo-worktree-input font-mono"
              maxLength={200}
              required
              value={branch}
              disabled={disabled}
              onChange={(event) => setBranch(event.target.value)}
            />
            <button type="submit" className={repositoryButton} disabled={disabled}>
              Create
            </button>
          </form>
        )}
        {status.changes.length > 0 && (
          <button
            type="button"
            className={primary}
            disabled={disabled || step !== 'commit' || status.requiresSigning}
            onClick={() => {
              remember()
              setCommit(status)
            }}
          >
            Commit {staged || ''} staged {staged === 1 ? 'file' : 'files'}
          </button>
        )}
        {/* Commits can be pushed while other edits stay uncommitted. */}
        {step !== 'blocked' && unpushed(status, repository.defaultBranch) && (
          <button
            type="button"
            className={primary}
            disabled={!!pushBlock}
            title={pushBlock ?? undefined}
            onClick={() =>
              void run(
                'Pushing branch…',
                () => services.local.push(repository.id, status.head!, status.branch!),
                'Branch pushed.',
              )
            }
          >
            Push
          </button>
        )}
        {step === 'pull-request' && (
          <button
            type="button"
            className={primary}
            disabled={disabled || !status.head}
            onClick={() => {
              remember()
              setRequest(status)
            }}
          >
            Create pull request
          </button>
        )}
      </footer>
      {commit && (
        <RepositoryCommitDialog
          snapshot={commit}
          current={status}
          busy={disabled}
          error={error}
          generateMessage={() =>
            services.local.generateCommitMessage(repository.id, {
              expectedHead: commit.head,
              expectedIndex: commit.indexVersion,
              expectedBranch: commit.branch!,
            })
          }
          returnFocus={returnFocus}
          close={() => setCommit(undefined)}
          commit={(value) =>
            run(
              'Creating local commit…',
              () => services.local.commit(repository.id, value),
              'Local commit created. Push the branch when you are ready.',
            )
          }
        />
      )}
      {request && (
        <PullRequestDialog
          repository={repository}
          snapshot={request}
          current={status}
          completed={controller.setFeedback}
          returnFocus={returnFocus}
          close={() => setRequest(undefined)}
        />
      )}
    </div>
  )
}
