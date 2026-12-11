import {
  repositoryWebUrl,
  type RepositoryTaskDraft,
  type LocalRepositoryStatus,
  type Repository,
} from '@inlark/core'
import { IconButton, Modal } from '@inlark/ui'
import { Box, ExternalLink, GitBranch, Monitor, ShieldCheck, Sparkles, X } from '@inlark/ui/icons'
import { useEffect, useRef, useState } from 'react'
import { useRepositoryServices } from './runtime'
import { useLocalRepository } from './useLocalRepository'
import { retainDiffSelection, type DiffSelection } from './worktree-model'
import { RevenueIcon } from '../revenuecat/RevenueIcon'
import { repositoryButton } from './presentation'
import { RepositorySetup } from './RepositorySetup'
import { RepositoryFiles } from './RepositoryFiles'
import { RepositoryDiff } from './RepositoryDiff'
import { RepositoryCommitDialog } from './RepositoryCommitDialog'
import { PullRequestDialog } from './PullRequestDialog'
import { RepositoryDependencies } from './RepositoryDependencies'
import { useOptionalWorkspaceTasks } from '../tasks/useWorkspaceTasks'
import { RepositoryTasks } from './RepositoryTasks'
import { useRepositoryTasks } from './useRepositoryTasks'
import { RepositoryToolbar } from './RepositoryToolbar'
import { useRepositoryPreference } from './useRepositoryPreference'
import { RepositoryQA, testsPages, type TestsPage } from './testing/RepositoryQA'
import { QaWorkspace } from '../qa/QaWorkspace'
import { ScreenHeader } from '../ScreenHeader'
import { RepositoryScreens } from './testing/RepositoryScreens'
import { RepositoryFlows } from './testing/RepositoryFlows'
import { UnderstandOverview } from './testing/UnderstandOverview'
import './repository-workspace.css'

type Tab = 'changes' | 'tasks' | 'tests' | 'overview' | 'dependencies'
const tabIds: Tab[] = ['changes', 'tasks', 'tests', 'overview', 'dependencies']
// Earlier versions stored stage and tool names; map them onto the tab that now holds them.
const legacyTabs: Record<string, Tab> = {
  understand: 'overview',
  plan: 'tasks',
  test: 'tests',
  release: 'changes',
  income: 'overview',
  qa: 'tests',
  screens: 'tests',
  flows: 'tests',
}
/** With nothing stored yet, open on Changes when there are changes and on Overview otherwise. */
const automatic = 'auto'
const toTab = (value: string): Tab | undefined =>
  (tabIds as string[]).includes(value) ? (value as Tab) : legacyTabs[value]
const tabValue = (v: unknown): v is string =>
  typeof v === 'string' && (v === automatic || toTab(v) !== undefined)
const tabs: { id: Tab; label: string; icon: typeof Monitor }[] = [
  { id: 'changes', label: 'Changes', icon: GitBranch },
  { id: 'tasks', label: 'Tasks', icon: Sparkles },
  { id: 'tests', label: 'Tests', icon: ShieldCheck },
  { id: 'overview', label: 'Overview', icon: Monitor },
  { id: 'dependencies', label: 'Dependencies', icon: Box },
]
const testsPageValue = (v: unknown): v is TestsPage | '' =>
  v === '' || testsPages.some((page) => page.id === v)

export function RepositoryWorkspace({
  repository,
  close,
  projectName,
  target,
  openHome,
  link,
}: {
  repository: Repository
  close: () => void
  projectName?: string
  target?: {
    section?: 'changes' | 'tasks' | 'dependencies' | 'qa'
    taskId?: string
    sequence?: number
  }
  openHome?: (view: 'revenue' | 'app-store') => void
  /** Where this repository lives, so Plan cards can also appear in Tasks. */
  link?: { accountId: string; projectId: string }
}) {
  const workspaceTasks = useOptionalWorkspaceTasks()
  const services = useRepositoryServices()
  const controller = useLocalRepository(repository.id)
  const tasks = useRepositoryTasks(repository.id)
  const [imported, setImported] = useRepositoryPreference<string[]>(
    repository.id,
    'tasks-imported',
    [],
    (value): value is string[] =>
      Array.isArray(value) && value.length <= 5000 && value.every((id) => typeof id === 'string'),
  )
  const importing = useRef(false)
  const trackTasks = workspaceTasks?.controller
  const planned = tasks.tasks
  /** Every Plan card also appears in Tasks, once; deleting it there doesn't bring it back. */
  useEffect(() => {
    if (!link || !trackTasks || !planned || importing.current) return
    const fresh = planned.filter((task) => !imported.includes(task.id))
    if (!fresh.length) return
    importing.current = true
    void (async () => {
      const done: string[] = []
      for (const task of fresh) {
        try {
          await trackTasks.trackRepositoryTask(
            {
              ...link,
              repositoryId: repository.id,
              label: repository.name,
              section: 'tasks',
            },
            task,
          )
          done.push(task.id)
        } catch {
          /* Retry on the next refresh. */
        }
      }
      importing.current = false
      if (done.length) setImported((before) => [...new Set([...before, ...done])])
    })()
  }, [
    link?.accountId,
    link?.projectId,
    trackTasks,
    planned,
    imported,
    repository.id,
    repository.name,
    setImported,
  ])
  const [storedTab, setTab] = useRepositoryPreference<string>(
    repository.id,
    'workspace-tab',
    automatic,
    tabValue,
  )
  // Each test page opens inside Tests, in place of the test views, until closed.
  const [testsPage, setTestsPage] = useRepositoryPreference<TestsPage | ''>(
    repository.id,
    'tests-page',
    '',
    testsPageValue,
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
        v.prompt.length <= 16000 &&
        (!('summary' in v) || (typeof v.summary === 'string' && v.summary.length <= 1000))),
  )
  useEffect(() => {
    if (!target?.section) return
    setTab(toTab(target.section) ?? 'overview')
  }, [target?.section, target?.sequence, setTab])
  const { status, busy, error, feedback, run } = controller
  const tab: Tab = toTab(storedTab) ?? (status?.changes.length ? 'changes' : 'overview')
  function openTestsPage(page: TestsPage) {
    setTestsPage(page)
    setTab('tests')
  }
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
  const workspaceMessage =
    busy ||
    error ||
    (tasks.running
      ? 'Codex is working in this repository. Changes appear here as they are made.'
      : '') ||
    feedback
  return (
    <section
      className="repo-workspace"
      aria-label={`${repository.name} repository workspace`}
      ref={workspacePopup}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (
          tab !== 'tasks' ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          event.key !== '/' ||
          event.ctrlKey ||
          event.metaKey ||
          event.altKey ||
          event.shiftKey ||
          (event.target instanceof Element &&
            event.target.closest('input, textarea, [contenteditable]'))
        )
          return
        const search = workspacePopup.current?.querySelector<HTMLInputElement>(
          'input[aria-label="Search tasks"]',
        )
        if (search) {
          event.preventDefault()
          search.focus()
        }
      }}
    >
      <ScreenHeader
        title={repository.name}
        subtitle={`${projectName ? projectName + ' · ' : ''}${repository.owner} / ${repository.name}`}
        className="items-center gap-1"
      >
        {openHome && (
          <IconButton label="Open revenue" onClick={() => openHome('revenue')}>
            <RevenueIcon size={15} aria-hidden />
          </IconButton>
        )}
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
        <IconButton label={`Close ${repository.name}`} onClick={close}>
          <X size={16} aria-hidden />
        </IconButton>
      </ScreenHeader>
      <nav className="repo-workspace-tabs" aria-label="Repository sections">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            aria-current={tab === id ? 'page' : undefined}
            disabled={!status || relocate}
            onClick={() => {
              setTab(id)
              if (id === 'tests') setTestsPage('')
            }}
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
            <div className="repo-release-changes">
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
                <p
                  role="status"
                  className="border-b border-border px-6 py-3 text-[12px] text-muted"
                >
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
              <div className="flex flex-wrap items-center gap-3 border-t border-border px-6 py-3">
                <div className="mr-auto min-w-0">
                  <p className="text-[11px] text-secondary">
                    {status.changes.length
                      ? `${status.changes.length} changed ${status.changes.length === 1 ? 'file' : 'files'}`
                      : 'No changes'}
                  </p>
                  <p className="mt-1 text-[10px] text-faint">
                    {status.requiresSigning
                      ? 'Signed commits are configured. Use your Git tools to commit.'
                      : 'Changes are checked automatically.'}
                  </p>
                </div>
                <button
                  type="button"
                  className={repositoryButton}
                  disabled={
                    disabled || !idle || !staged || !status.branch || status.requiresSigning
                  }
                  onClick={() => {
                    rememberTrigger()
                    setCommitSnapshot(status)
                  }}
                >
                  Commit {staged || ''} {staged === 1 ? 'file' : 'files'}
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
          </div>
          {tab === 'dependencies' && (
            <div className="repo-tab-content">
              <RepositoryDependencies
                key={`${status.path}:${status.branch}:${status.head}`}
                repositoryId={repository.id}
                prepareTask={prepareTask}
              />
            </div>
          )}
          {tab === 'overview' && (
            <div className="repo-tab-content">
              <UnderstandOverview
                repositoryId={repository.id}
                prepareTask={prepareTask}
                open={openTestsPage}
              />
            </div>
          )}
          {tab === 'tests' &&
            (testsPage ? (
              <div className="repo-tab-content">
                <div className="repo-stage-bar" role="group" aria-label="Test page">
                  <button type="button" onClick={() => setTestsPage('')}>
                    ← All tests
                  </button>
                  <span className="repo-stage-title">
                    {testsPages.find((page) => page.id === testsPage)?.label}
                  </span>
                </div>
                {testsPage === 'screens' ? (
                  <RepositoryScreens repositoryId={repository.id} prepareTask={prepareTask} />
                ) : testsPage === 'flows' ? (
                  <RepositoryFlows
                    repositoryId={repository.id}
                    head={status.head}
                    prepareTask={prepareTask}
                    initialMode="flows"
                  />
                ) : (
                  <QaWorkspace
                    accountId={link?.accountId ?? 'workspace'}
                    projects={[]}
                    retry={() => void controller.refresh()}
                    openCode={() => setTab('changes')}
                    only={{
                      projectId: link?.projectId ?? '',
                      projectName: projectName ?? '',
                      repository,
                    }}
                    section={testsPage === 'screen-map' ? 'screens' : 'runs'}
                  />
                )}
              </div>
            ) : (
              <RepositoryQA
                repositoryId={repository.id}
                status={status}
                prepareTask={prepareTask}
                initialView="overview"
                openPage={setTestsPage}
              />
            ))}
          <div
            hidden={tab !== 'tasks'}
            className="repo-tab-content repo-tasks-tab"
            style={tab !== 'tasks' ? { display: 'none' } : undefined}
          >
            <RepositoryTasks
              target={target}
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
        hidden={!workspaceMessage}
        className="min-h-10 border-t border-border bg-background/30 px-5 py-3 text-[11px] text-muted"
        role={error ? 'alert' : 'status'}
        aria-live="polite"
      >
        {workspaceMessage || null}
      </footer>
      {commitSnapshot && status && (
        <RepositoryCommitDialog
          snapshot={commitSnapshot}
          current={status}
          busy={disabled}
          error={error}
          generateMessage={() =>
            services.local.generateCommitMessage(repository.id, {
              expectedHead: commitSnapshot.head,
              expectedIndex: commitSnapshot.indexVersion,
              expectedBranch: commitSnapshot.branch!,
            })
          }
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
