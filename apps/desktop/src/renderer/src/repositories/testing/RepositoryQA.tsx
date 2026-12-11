import type {
  CheckRun,
  LocalRepositoryStatus,
  RepositoryFlows as FlowCatalog,
  RepositoryTaskDraft,
} from '@inlark/core'
import { Dropdown, IconButton, MenuItem } from '@inlark/ui'
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  GitBranch,
  Monitor,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Shuffle,
  Terminal,
  type IconComponent,
} from '@inlark/ui/icons'
import { useEffect, useRef, useState } from 'react'
import { useRepositoryCache, useRepositoryServices } from '../runtime'
import { repositoryError } from '../presentation'
import { useRepositoryPreference } from '../useRepositoryPreference'
import { checkActive, runState } from './model'
import {
  checkNeedsAttention,
  latestCheck,
  latestQaReport,
  qaViewPreference,
  reportDigest,
  reportNeedsAttention,
  scanDigest,
  type QaView,
} from './qa-model'
import { digestQaTask, documentWorkflowsTask, securityAuditTask, setupQaTask } from './qa-tasks'
import { exploratoryTestingTask } from './flow-tasks'
import { RepositoryChecks } from './RepositoryChecks'
import { RepositoryFlows } from './RepositoryFlows'
import { QaCheckDetail } from './QaCheckDetail'
import { QaReportDetail } from './QaReportDetail'
import { useRepositoryChecks } from './useRepositoryChecks'
import './testing.css'
import './qa.css'

const views: { id: QaView; label: string; icon: IconComponent }[] = [
  { id: 'overview', label: 'Overview', icon: ShieldCheck },
  { id: 'react-doctor', label: 'React Doctor', icon: Terminal },
  { id: 'expo-doctor', label: 'Expo Doctor', icon: Terminal },
  { id: 'security', label: 'Security audit', icon: ShieldCheck },
  { id: 'maestro', label: 'Maestro device tests', icon: Play },
  { id: 'exploratory', label: 'Exploratory testing', icon: Shuffle },
  { id: 'checks', label: 'All checks & history', icon: Terminal },
]

/** Pages the repository shows in place of the test views, opened from the same menu. */
export type TestsPage = 'screens' | 'flows' | 'screen-map' | 'run-history'
export const testsPages: { id: TestsPage; label: string; icon: IconComponent }[] = [
  { id: 'screens', label: 'Screens', icon: Monitor },
  { id: 'flows', label: 'User flows', icon: Shuffle },
  { id: 'screen-map', label: 'Screen map', icon: Monitor },
  { id: 'run-history', label: 'Run history', icon: Terminal },
]

function SourceRow({
  icon: Icon,
  title,
  label,
  state = 'unknown',
  digest,
  detail = false,
  timestamp,
  open,
  action,
  actionLabel,
}: {
  icon: IconComponent
  title: string
  label: string
  state?: string
  digest: string
  /** Only rows that need a closer look spell out their digest; the rest keep it in a tooltip. */
  detail?: boolean
  timestamp?: number
  open: () => void
  action?: () => void
  actionLabel?: string
}) {
  return (
    <article className="qa-source-row">
      <button
        type="button"
        className="qa-source-open"
        title={digest}
        onClick={open}
        aria-label={`${title}: ${label}. ${digest}`}
      >
        <Icon size={16} strokeWidth={1.65} aria-hidden />
        <div className="qa-row-copy">
          <div>
            <strong>{title}</strong>
            <span className="qa-row-state" data-state={state}>
              {label}
            </span>
          </div>
          {detail && <p title={digest}>{digest}</p>}
        </div>
        {timestamp !== undefined && (
          <time
            dateTime={new Date(timestamp).toISOString()}
            title={new Date(timestamp).toLocaleString()}
          >
            {new Date(timestamp).toDateString() === new Date().toDateString()
              ? new Date(timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
              : new Date(timestamp).toLocaleDateString([], { month: 'short', day: 'numeric' })}
          </time>
        )}
        <ChevronRight size={14} aria-hidden />
      </button>
      {action && (
        <button
          type="button"
          className="qa-row-action"
          aria-label={`${actionLabel} ${title}`}
          onClick={action}
        >
          {actionLabel}
        </button>
      )}
    </article>
  )
}

export function RepositoryQA({
  repositoryId,
  status,
  prepareTask,
  initialView = 'overview',
  openPage,
}: {
  repositoryId: string
  status: LocalRepositoryStatus
  prepareTask: (draft: RepositoryTaskDraft) => void
  initialView?: QaView
  /** Opens one of the repository's other test pages in place of these views. */
  openPage?: (page: TestsPage) => void
}) {
  const services = useRepositoryServices()
  const cache = useRepositoryCache()
  const controller = useRepositoryChecks(repositoryId)
  const { environment, runs = [], error } = controller
  const [storedView, setStoredView] = useRepositoryPreference(
    repositoryId,
    'qa-view',
    initialView,
    qaViewPreference,
  )
  const view: QaView = storedView === 'screens' || storedView === 'flows' ? 'overview' : storedView
  const setView = (next: QaView) => {
    if (next === 'screens' || next === 'flows') openPage?.(next)
    else setStoredView(next)
  }
  const [flowResource, setFlows] = useState<
    { repositoryId: string; data: FlowCatalog } | undefined
  >(() => {
    const data = cache.peek<FlowCatalog>(repositoryId, 'flows')
    return data ? { repositoryId, data } : undefined
  })
  const [flowError, setFlowError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [revision, setRevision] = useState(0)
  const [checkRequest, setCheckRequest] = useState<{
    profileId: string
    runId?: string
    sequence: number
  }>()
  const viewPicker = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    viewPicker.current?.focus({ preventScroll: true })
  }, [view])
  const flows = flowResource?.repositoryId === repositoryId ? flowResource.data : undefined
  useEffect(() => {
    let active = true
    void (async () => {
      if (revision) await cache.invalidate(repositoryId, 'flows')
      return services.flows.list(repositoryId)
    })()
      .then((data) => {
        if (active) {
          setFlows({ repositoryId, data })
          setFlowError('')
        }
      })
      .catch((cause) => {
        if (active) setFlowError(repositoryError(cause, 'Could not load workflow evidence.'))
      })
    return () => {
      active = false
    }
  }, [repositoryId, services, cache, revision])
  async function refresh() {
    if (refreshing) return
    setRefreshing(true)
    setRevision((value) => value + 1)
    try {
      await controller.refresh()
    } finally {
      setRefreshing(false)
    }
  }
  const reports = environment?.qaReports ?? []
  const security = latestQaReport(reports, 'cloudflare-security', status.branch)
  const maestro = latestQaReport(reports, 'maestro', status.branch)
  const profiles = environment?.configuration.profiles ?? []
  const doctor = (id: string) =>
    profiles.find(
      (profile) => profile.id === id || profile.name.toLowerCase() === id.replace('-', ' '),
    )
  const currentRuns = runs
    .filter((run) => run.branch === status.branch)
    .sort((a, b) => b.startedAt - a.startedAt)
  const latestRuns = currentRuns.filter(
    (run, index) => currentRuns.findIndex((other) => other.profile.id === run.profile.id) === index,
  )
  const attentionRuns = latestRuns.filter(checkNeedsAttention)
  const activeRun = runs.find((run) => checkActive(run.state))
  const latestSession = flows?.explorations
    .filter((session) => session.sourceCommit === status.head)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0]
  const securityLeads =
    security?.findings.filter((finding) =>
      ['confirmed', 'needs_validation'].includes(finding.verdict),
    ).length ?? 0
  const title = views.find((item) => item.id === view)?.label ?? 'Overview'
  const canRun = (id: string) =>
    !!doctor(id) &&
    !!environment?.dockerAvailable &&
    !!environment?.dockerfileExists &&
    !activeRun &&
    !controller.busy
  async function runDoctor(id: string) {
    const profile = doctor(id)
    if (!profile || !canRun(id)) {
      setView(id as QaView)
      return
    }
    const run = await controller.start(profile.id)
    if (run) openDoctor(id, run)
  }
  function openDoctor(id: string, run?: CheckRun) {
    const profile = doctor(id)
    if (profile) setCheckRequest({ profileId: profile.id, runId: run?.id, sequence: Date.now() })
    setView(id as QaView)
  }
  return (
    <section className="qa-workspace" aria-label="Repository quality assurance">
      <header className="qa-toolbar">
        <div className="qa-location">
          {view !== 'overview' && (
            <IconButton label="Back to QA overview" onClick={() => setView('overview')}>
              <ArrowLeft size={14} aria-hidden />
            </IconButton>
          )}
          <h2>
            <Dropdown
              trigger={
                <button
                  type="button"
                  className="qa-view-picker"
                  ref={viewPicker}
                  aria-label={`QA view: ${title}`}
                >
                  {title}
                  <ChevronDown size={12} aria-hidden />
                </button>
              }
            >
              {views.map(({ id, label, icon: Icon }) => (
                <MenuItem key={id} onClick={() => setView(id)}>
                  <Icon size={14} aria-hidden />
                  {label}
                  {view === id && <Check size={12} className="ml-auto" aria-hidden />}
                </MenuItem>
              ))}
              {openPage && (
                <div className="menu-label px-2.5 pt-2.5 pb-1 text-[11px] text-muted">
                  Screens & history
                </div>
              )}
              {openPage &&
                testsPages.map(({ id, label, icon: Icon }) => (
                  <MenuItem key={id} onClick={() => openPage(id)}>
                    <Icon size={14} aria-hidden />
                    {label}
                  </MenuItem>
                ))}
            </Dropdown>
          </h2>
          <span className="qa-branch" title={status.branch ?? 'Detached HEAD'}>
            <GitBranch size={12} aria-hidden />
            {status.branch ?? 'Detached HEAD'}
          </span>
        </div>
        <div className="qa-toolbar-actions">
          <IconButton
            label="Refresh QA evidence"
            disabled={refreshing}
            onClick={() => void refresh()}
          >
            <RefreshCw size={14} aria-hidden />
          </IconButton>
          {view === 'overview' && (
            <button
              type="button"
              className="qa-quiet-action"
              disabled={!latestRuns.length && !reports.length}
              onClick={() =>
                prepareTask(
                  digestQaTask(
                    latestRuns,
                    reports.filter((report) => report.branch === status.branch),
                  ),
                )
              }
            >
              Review results
            </button>
          )}
          <Dropdown
            trigger={
              <button type="button" className="qa-primary">
                <Plus size={13} aria-hidden />
                New run
                <ChevronDown size={11} aria-hidden />
              </button>
            }
          >
            <MenuItem
              onClick={() => void runDoctor('react-doctor')}
              disabled={controller.busy || !!activeRun}
            >
              <Terminal size={14} aria-hidden />
              React Doctor
            </MenuItem>
            <MenuItem
              onClick={() => void runDoctor('expo-doctor')}
              disabled={controller.busy || !!activeRun}
            >
              <Terminal size={14} aria-hidden />
              Expo Doctor
            </MenuItem>
            <MenuItem onClick={() => prepareTask(securityAuditTask())}>
              <ShieldCheck size={14} aria-hidden />
              Security audit
            </MenuItem>
            <MenuItem onClick={() => prepareTask(setupQaTask())}>
              <Play size={14} aria-hidden />
              Maestro device tests
            </MenuItem>
            <MenuItem onClick={() => prepareTask(exploratoryTestingTask())}>
              <Shuffle size={14} aria-hidden />
              Exploratory session
            </MenuItem>
            <MenuItem onClick={() => prepareTask(documentWorkflowsTask())}>
              <GitBranch size={14} aria-hidden />
              Discover features & workflows
            </MenuItem>
            <MenuItem onClick={() => prepareTask(setupQaTask())}>Configure QA…</MenuItem>
          </Dropdown>
        </div>
      </header>
      {error && (
        <p className="checks-error" role="alert">
          {error}
          <button type="button" onClick={() => void refresh()}>
            Try again
          </button>
        </p>
      )}
      {environment?.qaReportError && (
        <p className="checks-error" role="alert">
          {environment.qaReportError}
        </p>
      )}
      {environment?.featureError && (
        <p className="checks-error" role="alert">
          {environment.featureError} Feature inventory is unavailable.
        </p>
      )}
      {flowError && <p className="checks-notice">{flowError}</p>}
      {view === 'overview' ? (
        <div className="qa-overview">
          {!environment ? (
            error ? (
              <div className="checks-empty">
                <p>QA evidence couldn’t be loaded.</p>
                <button type="button" onClick={() => void refresh()}>
                  Try again
                </button>
              </div>
            ) : (
              <div className="qa-loading" role="status" aria-label="Loading QA dashboard">
                {[0, 1, 2, 3].map((index) => (
                  <div key={index} />
                ))}
              </div>
            )
          ) : (
            <>
              <div className="qa-status-line">
                <span>
                  <AlertCircle size={13} aria-hidden />
                  {attentionRuns.length
                    ? `${attentionRuns.length} checks need attention`
                    : latestRuns.length
                      ? 'No check findings reported'
                      : 'No scan evidence yet'}
                </span>
                {securityLeads > 0 && (
                  <button type="button" onClick={() => setView('security')}>
                    {securityLeads} security findings & leads
                    <ArrowUpRight size={11} aria-hidden />
                  </button>
                )}
                {!!status.changes.length && (
                  <span
                    className="qa-working-note"
                    title="Results reflect files when checked. Rerun after changing the working tree."
                  >
                    Uncommitted changes
                  </span>
                )}
              </div>
              <section className="qa-source-list" aria-label="Latest scans">
                <h3>Checks</h3>
                {(['react-doctor', 'expo-doctor'] as const).map((id) => {
                  const profile = doctor(id)
                  const run = profile ? latestCheck(runs, profile.id, status.branch) : undefined
                  const attention = run && checkNeedsAttention(run)
                  return (
                    <SourceRow
                      key={id}
                      icon={Terminal}
                      title={id === 'react-doctor' ? 'React Doctor' : 'Expo Doctor'}
                      state={attention ? 'failed' : run?.state}
                      label={
                        run
                          ? run.partial
                            ? 'Partial'
                            : run.state === 'passed' && attention
                              ? 'Findings'
                              : runState(run.state)
                          : profile
                            ? 'Not run'
                            : 'Not configured'
                      }
                      digest={scanDigest(run)}
                      detail={!!attention}
                      timestamp={run?.startedAt}
                      open={() => openDoctor(id, run)}
                      action={() => void runDoctor(id)}
                      actionLabel={canRun(id) ? 'Run' : 'Open'}
                    />
                  )
                })}
                <SourceRow
                  icon={ShieldCheck}
                  title="Security audit"
                  state={reportNeedsAttention(security) ? 'attention' : 'unknown'}
                  detail={reportNeedsAttention(security)}
                  label={security?.status ?? 'Not run'}
                  digest={reportDigest(security)}
                  timestamp={security ? Date.parse(security.updatedAt) : undefined}
                  open={() => setView('security')}
                  action={() => prepareTask(securityAuditTask())}
                  actionLabel="New audit"
                />
                <SourceRow
                  icon={Play}
                  title="Device tests"
                  state={reportNeedsAttention(maestro) ? 'attention' : 'unknown'}
                  detail={reportNeedsAttention(maestro)}
                  label={maestro?.status ?? 'Not run'}
                  digest={reportDigest(maestro)}
                  timestamp={maestro ? Date.parse(maestro.updatedAt) : undefined}
                  open={() => setView('maestro')}
                  action={() => prepareTask(setupQaTask())}
                  actionLabel="Set up"
                />
              </section>
              <section
                className="qa-source-list qa-behavior-list"
                aria-label="Application behavior"
              >
                <h3>Behavior</h3>
                <SourceRow
                  icon={Shuffle}
                  title="Exploratory testing"
                  detail={latestSession?.status === 'blocked'}
                  state={latestSession?.status === 'blocked' ? 'attention' : 'unknown'}
                  label={latestSession?.status ?? 'Not tested'}
                  digest={
                    latestSession
                      ? `${latestSession.cases.length} ${latestSession.cases.length === 1 ? 'experiment' : 'experiments'} · ${latestSession.findings.length} ${latestSession.findings.length === 1 ? 'finding' : 'findings'}. ${latestSession.summary}`
                      : 'Try edge cases, interruptions, and recovery paths.'
                  }
                  timestamp={latestSession ? Date.parse(latestSession.updatedAt) : undefined}
                  open={() => setView('exploratory')}
                  action={() => prepareTask(exploratoryTestingTask())}
                  actionLabel="Explore"
                />
              </section>
              <div className="qa-overview-footer">
                <button type="button" onClick={() => setView('checks')}>
                  All checks & run history
                  <ChevronRight size={12} aria-hidden />
                </button>
              </div>
            </>
          )}
        </div>
      ) : view === 'react-doctor' || view === 'expo-doctor' ? (
        <QaCheckDetail
          key={view}
          repositoryId={repositoryId}
          profile={doctor(view)}
          status={status}
          controller={controller}
          prepareTask={prepareTask}
          request={checkRequest}
          requestHandled={() => setCheckRequest(undefined)}
        />
      ) : view === 'checks' ? (
        <RepositoryChecks
          repositoryId={repositoryId}
          status={status}
          prepareTask={prepareTask}
          controller={controller}
          request={checkRequest}
          requestHandled={() => setCheckRequest(undefined)}
        />
      ) : view === 'security' || view === 'maestro' ? (
        <QaReportDetail
          repositoryId={repositoryId}
          reports={reports}
          provider={view === 'security' ? 'cloudflare-security' : 'maestro'}
          branch={status.branch}
          head={status.head}
          prepareTask={prepareTask}
        />
      ) : (
        <>
          <RepositoryFlows
            key={view}
            repositoryId={repositoryId}
            head={status.head}
            prepareTask={prepareTask}
            initialMode="explorations"
            openFlows={() => openPage?.('flows')}
          />
        </>
      )}
    </section>
  )
}
