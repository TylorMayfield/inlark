import {
  repositoryWebUrl,
  type RepositoryTaskDraft,
  type LocalRepositoryStatus,
  type Repository,
} from '@inlark/core'
import { IconButton, Modal } from '@inlark/ui'
import {
  ArrowLeft,
  Box,
  Check,
  ExternalLink,
  FileImage,
  GitBranch,
  Terminal,
} from '@inlark/ui/icons'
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
import { RepositoryDependencies } from './RepositoryDependencies'
import { RepositoryTasks } from './RepositoryTasks'
import { useRepositoryTasks } from './useRepositoryTasks'
import { RepositoryToolbar } from './RepositoryToolbar'
import { useRepositoryPreference } from './useRepositoryPreference'
import { RepositoryChecks } from './testing/RepositoryChecks'
import { RepositoryScreens } from './testing/RepositoryScreens'
import './repository-workspace.css'

export function RepositoryWorkspace({
  repository,
  close,
  projectName,
}: {
  repository: Repository
  close: () => void
  projectName?: string
}) {
  const services = useRepositoryServices()
  const controller = useLocalRepository(repository.id)
  const tasks = useRepositoryTasks(repository.id)
  const [tab, setTab] = useRepositoryPreference<
    'changes' | 'dependencies' | 'tests' | 'screens' | 'tasks'
  >(
    repository.id,
    'workspace-tab',
    'changes',
    (v): v is 'changes' | 'dependencies' | 'tests' | 'screens' | 'tasks' =>
      typeof v === 'string' && ['changes', 'dependencies', 'tests', 'screens', 'tasks'].includes(v),
  )
  const [taskDraft, setTaskDraft] = useRepositoryPreference<RepositoryTaskDraft | null>(
    repository.id,
    'task-draft',
    null,
    (v): v is RepositoryTaskDraft | null =>
      v === null ||
      (typeof v === 'object' &&
        'title' in v &&
        typeof v.title === 'string' &&
        v.title.length <= 160 &&
        'prompt' in v &&
        typeof v.prompt === 'string' &&
        v.prompt.length <= 16000),
  )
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
  useEffect(() => {
    workspacePopup.current?.focus({ preventScroll: true })
  }, [])
  function rememberTrigger() {
    actionTrigger.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
  }
  function returnFocus() {
    const trigger = actionTrigger.current
    return trigger?.isConnected && !trigger.matches(':disabled') ? trigger : workspacePopup.current
  }
  const disabled = Boolean(busy) || tasks.running || tasks.busy
  const idle = Boolean(status && !status.operation)
  const clean = idle && status!.changes.length === 0
  const staged = status?.changes.filter((file) => file.index).length ?? 0
  const isDefault = status?.branch === repository.defaultBranch
  function prepareTask(draft: RepositoryTaskDraft) {
    setTaskDraft(draft)
    setTab('tasks')
  }
  return (
    <section
      className="repo-workspace"
      aria-label={`${repository.name} repository workspace`}
      ref={workspacePopup}
      tabIndex={-1}
    >
      <header className="repo-workspace-heading">
        <div className="repo-workspace-breadcrumb">
          <button type="button" onClick={close}>
            <ArrowLeft size={13} aria-hidden />
            {projectName ?? 'Projects'}
          </button>
          <span aria-hidden>/</span>
          <span>{repository.owner}</span>
        </div>
        <div className="repo-workspace-title">
          <GitBranch size={22} className="text-muted" aria-hidden />
          <div className="min-w-0 flex-1">
            <h1>{repository.name}</h1>
            {repository.description && <p>{repository.description}</p>}
          </div>
          <IconButton
            label="Open repository on GitHub"
            onClick={() =>
              void services
                .open(repositoryWebUrl(repository))
                .catch(() => controller.setFeedback('Could not open GitHub. Try again.'))
            }
          >
            <ExternalLink size={15} aria-hidden />
          </IconButton>
        </div>
      </header>
      <nav className="repo-workspace-tabs" aria-label="Repository sections">
        {(
          [
            { id: 'changes', label: 'Changes', icon: GitBranch },
            { id: 'dependencies', label: 'Dependencies', icon: Box },
            { id: 'tests', label: 'Tests', icon: Check },
            { id: 'screens', label: 'Screens', icon: FileImage },
            { id: 'tasks', label: 'Codex tasks', icon: Terminal },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            aria-current={tab === id ? 'page' : undefined}
            disabled={id !== 'changes' && (!status || relocate)}
            onClick={() => setTab(id)}
          >
            <Icon size={14} aria-hidden />
            {label}
            {id === 'changes' && !!status?.changes.length && <span>{status.changes.length}</span>}
            {id === 'tasks' && !!tasks.tasks?.length && <span>{tasks.tasks.length}</span>}
          </button>
        ))}
      </nav>
      {status && !relocate ? (
        <>
          <div
            hidden={tab !== 'changes'}
            className="repo-tab-content"
            style={tab !== 'changes' ? { display: 'none' } : undefined}
          >
            <RepositoryToolbar
              repository={repository}
              status={status}
              disabled={disabled}
              run={run}
              refresh={controller.refresh}
              createBranch={() => {
                rememberTrigger()
                setBranchName('')
                setBranchDialog(true)
              }}
              changeFolder={() => setRelocate(true)}
              feedback={controller.setFeedback}
            />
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
          </div>
          {tab === 'tests' && (
            <RepositoryChecks
              repositoryId={repository.id}
              status={status}
              prepareTask={prepareTask}
            />
          )}
          {tab === 'screens' && (
            <RepositoryScreens repositoryId={repository.id} prepareTask={prepareTask} />
          )}
          <div
            hidden={tab !== 'dependencies'}
            className="repo-tab-content"
            style={tab !== 'dependencies' ? { display: 'none' } : undefined}
          >
            <RepositoryDependencies
              key={`${status.path}:${status.branch}:${status.head}`}
              repositoryId={repository.id}
              prepareTask={(draft) => {
                setTaskDraft(draft)
                setTab('tasks')
              }}
            />
          </div>
          <div
            hidden={tab !== 'tasks'}
            className="repo-tab-content"
            style={tab !== 'tasks' ? { display: 'none' } : undefined}
          >
            <RepositoryTasks
              repositoryId={repository.id}
              controller={tasks}
              status={status}
              draft={taskDraft}
              setDraft={setTaskDraft}
              reviewChanges={() => setTab('changes')}
            />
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
          (tasks.running
            ? 'Codex is working in this repository. Changes appear here as they are made.'
            : '') ||
          feedback ||
          null}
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
    </section>
  )
}
