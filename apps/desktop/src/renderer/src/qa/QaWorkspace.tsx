import { IconButton, Select } from '@inlark/ui'
import { ChevronRight, GitBranch, Play, Plus, RefreshCw, Search, X } from '@inlark/ui/icons'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Repository } from '@inlark/core'
import type { Project } from '../Projects'
import { codeRepositories } from '../CodeProjects'
import { stringPreference, useRepositoryPreference } from '../repositories/useRepositoryPreference'
import {
  currentEntries,
  currentIssues,
  entryIssues,
  entryNeedsAttention,
  entryState,
  flowTestResult,
  qaEntries,
  qaHubTab,
  type QaEntry,
  type QaHubTab,
  type QaIssue,
  type QaSelection,
  type QaSnapshot,
} from '../repositories/testing/qa-hub-model'
import { checkActive } from '../repositories/testing/model'
import { useQaPortfolio } from './useQaPortfolio'
import { EvidenceLabel, QaEntryDetails, QaIssueDetails, QaIssueAction } from './QaDetails'
import { QaNewRun, type QaRunRequest } from './QaNewRun'
import { QaScreens } from './QaScreens'
import { QaScreenDetails, QaScreenMap, screenKey } from './QaScreenMap'
import { QaProbe } from './QaProbe'
import './qa-hub.css'
import {
  activeHistoryEntry,
  runHistoryKey,
  stringListPreference,
  unavailableEvidenceKey,
  visibleHistory,
} from './history'

const tabs: { id: QaHubTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'findings', label: 'Findings' },
  { id: 'screens', label: 'Screens' },
  { id: 'workflows', label: 'Workflows' },
  { id: 'runs', label: 'Runs' },
]
const date = (value: number) =>
  new Date(value).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
function scanEntry(snapshot: QaSnapshot, source: string) {
  return currentEntries(snapshot).find((entry) =>
    source === 'maestro'
      ? (entry.kind === 'check' && !!entry.value.maestro && !entry.value.maestro.probe) ||
        (entry.kind === 'report' && entry.value.provider === 'maestro')
      : source === 'security'
        ? entry.kind === 'report' && entry.value.provider === 'cloudflare-security'
        : entry.kind === 'check' &&
          `${entry.value.profile.name} ${entry.value.profile.id}`
            .toLowerCase()
            .replaceAll(' ', '-')
            .includes(source),
  )
}

export function QaWorkspace({
  accountId,
  projects,
  loading = false,
  error = false,
  retry,
  openCode,
  only,
  section,
}: {
  accountId: string
  projects: Project[]
  loading?: boolean
  error?: boolean
  retry: () => void
  openCode: (location?: { projectId: string; repositoryId: string }) => void
  /** Show one repository's evidence, inside its Tests tab, without the app picker. */
  only?: { projectId: string; projectName: string; repository: Repository }
  /** Show one section without the section tabs. */
  section?: QaHubTab
}) {
  const apps = useMemo(
    () =>
      only
        ? [
            {
              repository: only.repository,
              projectId: only.projectId,
              projectName: only.projectName,
            },
          ]
        : [
            ...new Map(
              codeRepositories(projects).map(({ project, repository }) => [
                repository.id,
                { repository, projectId: project.id, projectName: project.name },
              ]),
            ).values(),
          ],
    [projects, only?.projectId, only?.projectName, only?.repository],
  )
  const portfolio = useQaPortfolio(apps)
  const [scope, setScope] = useRepositoryPreference(accountId, 'qa-app', '', stringPreference)
  const [storedTab, setTab] = useRepositoryPreference<QaHubTab>(
    accountId,
    'qa-tab',
    'overview',
    qaHubTab,
  )
  const tab = section ?? storedTab
  const [query, setQuery] = useState('')
  const [clearedHistory, setClearedHistory] = useRepositoryPreference<string[]>(
    accountId,
    'qa-cleared-history',
    [],
    stringListPreference,
  )
  const [dismissedEvidence, setDismissedEvidence] = useRepositoryPreference<string[]>(
    accountId,
    'qa-dismissed-evidence',
    [],
    stringListPreference,
  )
  const [historyNotice, setHistoryNotice] = useState('')
  const [probing, setProbing] = useState<string | null>(null)
  const [selection, setSelection] = useState<QaSelection | null>(null)
  const [newRun, setNewRun] = useState<QaRunRequest | null>(null)
  const [limit, setLimit] = useState(50)
  const trigger = useRef<HTMLElement | null>(null)
  const panel = useRef<HTMLElement>(null)
  const runButton = useRef<HTMLButtonElement>(null)
  const activeScope = apps.some((app) => app.repository.id === scope) ? scope : ''
  useEffect(() => {
    setHistoryNotice('')
  }, [accountId, activeScope, query])
  useEffect(() => {
    panel.current?.focus({ preventScroll: true })
  }, [selection?.key])
  const snapshots = portfolio.snapshots.filter(
    (snapshot) => !activeScope || snapshot.app.repository.id === activeScope,
  )
  const entries = snapshots.flatMap(qaEntries).sort((a, b) => b.updatedAt - a.updatedAt)
  const issues = snapshots
    .flatMap(currentIssues)
    .sort((a, b) => b.entry.updatedAt - a.entry.updatedAt)
  const attentionRuns = snapshots
    .flatMap(currentEntries)
    .filter((entry) => entryNeedsAttention(entry) && entryIssues(entry).length === 0)
  const allIssues = entries.flatMap(entryIssues)
  const selectedIssue =
    selection?.kind === 'issue' ? allIssues.find((issue) => issue.key === selection.key) : undefined
  const selectedEntry =
    selectedIssue?.entry ??
    (selection?.kind === 'entry' ? entries.find((entry) => entry.key === selection.key) : undefined)
  const selectedSnapshot = selectedEntry
    ? snapshots.find((snapshot) => snapshot.app.repository.id === selectedEntry.appId)
    : undefined
  const anyLoading = loading || snapshots.some((snapshot) => snapshot.loading)
  const selectedRoute =
    selection?.kind === 'route'
      ? snapshots
          .flatMap((snapshot) =>
            (snapshot.scan?.screens ?? []).map((screen) => ({ snapshot, screen })),
          )
          .find((item) => screenKey(item.snapshot, item.screen) === selection.key)
      : undefined
  const allUnavailable = snapshots.filter(
    (snapshot) => snapshot.errors.length || (snapshot.status === undefined && !snapshot.loading),
  )
  const unavailable = allUnavailable.filter(
    (snapshot) => !dismissedEvidence.includes(unavailableEvidenceKey(snapshot)),
  )
  const dismissedCount = allUnavailable.length - unavailable.length
  const unattached = snapshots.filter((snapshot) => snapshot.status === null)
  const runs = entries.filter((entry) => !['flow', 'screen', 'scan'].includes(entry.kind))
  const blocked = snapshots
    .flatMap(currentEntries)
    .filter(
      (entry) =>
        ['blocked', 'interrupted'].includes(entry.state) ||
        (entry.kind === 'check' && entry.state === 'failed' && entry.value.exitCode == null),
    ).length
  const running = runs.filter((entry) =>
    entry.kind === 'check'
      ? checkActive(entry.state)
      : entry.kind === 'task' && entry.state === 'running',
  )
  const matching = (text: string) => text.toLowerCase().includes(query.trim().toLowerCase())
  function choose(value: QaSelection) {
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setSelection(value)
  }
  function closeDetails() {
    setSelection(null)
    requestAnimationFrame(() =>
      (trigger.current?.isConnected ? trigger.current : runButton.current)?.focus({
        preventScroll: true,
      }),
    )
  }
  function changeTab(value: QaHubTab) {
    setTab(value)
    setSelection(null)
    setQuery('')
    setLimit(50)
  }
  function prepare(request: QaRunRequest) {
    setNewRun(request)
  }
  function appName(id: string) {
    return apps.find((app) => app.repository.id === id)?.repository.name ?? 'App'
  }
  function selectEntry(entry: QaEntry) {
    choose({ kind: 'entry', key: entry.key })
  }
  function selectIssue(issue: QaIssue) {
    choose({ kind: 'issue', key: issue.key })
  }
  function issueTable(rows: QaIssue[]) {
    return (
      <table className="qa-hub-table qa-hub-findings">
        <thead>
          <tr>
            <th>Finding</th>
            <th>App</th>
            <th>Source</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((issue) => (
            <tr
              key={issue.key}
              data-clickable
              data-selected={selectedIssue?.key === issue.key || undefined}
              onClick={(event) => {
                // The title button covers the keyboard; the rest of the row follows the pointer.
                if (!(event.target as Element).closest('button')) selectIssue(issue)
              }}
            >
              <td>
                <button
                  type="button"
                  className="qa-hub-row-title"
                  aria-pressed={selectedIssue?.key === issue.key}
                  onClick={() => selectIssue(issue)}
                >
                  <span>{issue.title}</span>
                  <EvidenceLabel issue={issue} />
                </button>
              </td>
              <td>{appName(issue.entry.appId)}</td>
              <td>{issue.source}</td>
              <td>
                <span className="qa-hub-status" data-state={issue.state}>
                  {issue.state}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    )
  }
  function empty(title: string, body: string, action?: { label: string; run: () => void }) {
    return (
      <div className="qa-hub-empty">
        <h3>{title}</h3>
        <p>{body}</p>
        {action && (
          <button type="button" className="qa-hub-button" onClick={action.run}>
            {action.label}
          </button>
        )}
      </div>
    )
  }
  function entryTable(rows: QaEntry[]) {
    return (
      <table className="qa-hub-table">
        <thead>
          <tr>
            <th>Run</th>
            <th>App</th>
            <th>Result</th>
            <th>Updated</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((entry) => (
            <tr
              key={entry.key}
              data-clickable
              data-selected={selectedEntry?.key === entry.key || undefined}
              onClick={(event) => {
                // The title button covers the keyboard; the rest of the row follows the pointer.
                if (!(event.target as Element).closest('button')) selectEntry(entry)
              }}
            >
              <td>
                <button
                  type="button"
                  className="qa-hub-row-title"
                  onClick={() => selectEntry(entry)}
                  aria-pressed={selectedEntry?.key === entry.key}
                >
                  <span>{entry.title}</span>
                  <small>
                    {entry.source}
                    {entry.branch ? ` · ${entry.branch}` : ''}
                  </small>
                </button>
              </td>
              <td>{appName(entry.appId)}</td>
              <td>
                <span className="qa-hub-status" data-state={entryState(entry)}>
                  {entryState(entry)}
                </span>
              </td>
              <td className="qa-hub-updated">{date(entry.updatedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    )
  }
  const visibleIssues = issues.filter((issue) =>
    matching(`${issue.title} ${issue.detail} ${issue.source} ${appName(issue.entry.appId)}`),
  )
  const visibleRuns = visibleHistory(runs, clearedHistory).filter((entry) =>
    matching(`${entry.title} ${entry.source} ${entry.branch ?? ''} ${appName(entry.appId)}`),
  )
  const clearableRuns = visibleRuns.filter((entry) => !activeHistoryEntry(entry))
  const clearedInScope = runs.some((entry) => clearedHistory.includes(runHistoryKey(entry)))
  function clearHistory() {
    const keys = clearableRuns.map(runHistoryKey)
    setClearedHistory((previous) => [...new Set([...previous, ...keys])])
    if (selectedEntry && keys.includes(runHistoryKey(selectedEntry))) closeDetails()
    setHistoryNotice(
      `${keys.length} completed ${keys.length === 1 ? 'run cleared' : 'runs cleared'} from history. Findings and evidence are preserved.`,
    )
    setLimit(50)
  }
  const flowEntries = entries
    .filter((entry): entry is Extract<QaEntry, { kind: 'flow' }> => entry.kind === 'flow')
    .filter((entry) => matching(`${entry.title} ${entry.value.goal} ${appName(entry.appId)}`))
  const search = tab !== 'overview' && (
    <label className="input-group qa-hub-search">
      <Search size={13} aria-hidden />
      <input
        aria-label={`Search QA ${tab}`}
        placeholder={`Find ${tab}…`}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
    </label>
  )
  return (
    <section
      className="qa-hub"
      aria-label="QA workspace"
      onKeyDown={(event) => {
        if (
          event.key === 'Escape' &&
          selection &&
          !newRun &&
          probing === null &&
          !event.defaultPrevented &&
          !(event.target instanceof Element && event.target.closest('[role="dialog"]'))
        ) {
          event.preventDefault()
          closeDetails()
        }
      }}
    >
      <header className="qa-hub-header">
        {!only && <h1>QA</h1>}
        {!only && (
          <Select
            aria-label="QA app filter"
            value={activeScope}
            options={[
              { value: '', label: 'All apps' },
              ...apps.map((app) => ({ value: app.repository.id, label: app.repository.name })),
            ]}
            onValueChange={(value) => {
              setScope(value)
              setSelection(null)
              setQuery('')
            }}
          />
        )}
        {section && search}
        <div className="qa-hub-header-actions">
          <IconButton
            label="Refresh QA results"
            disabled={portfolio.refreshing || loading}
            onClick={() => {
              retry()
              void portfolio.refresh()
            }}
          >
            <RefreshCw
              size={15}
              aria-hidden
              className={portfolio.refreshing ? 'qa-hub-refreshing' : undefined}
            />
          </IconButton>
          <button
            ref={runButton}
            type="button"
            className="qa-hub-primary"
            disabled={!apps.length || loading}
            onClick={() => prepare({ appId: activeScope || undefined })}
          >
            <Plus size={14} aria-hidden />
            New run
          </button>
        </div>
      </header>
      {!section && (
        <nav className="qa-hub-tabs" aria-label="QA sections">
          {!section &&
            tabs.map((item) => (
              <button
                type="button"
                key={item.id}
                aria-current={tab === item.id ? 'page' : undefined}
                onClick={() => changeTab(item.id)}
              >
                {item.label}
                {item.id === 'findings' && issues.length > 0 && <span>{issues.length}</span>}
                {item.id === 'runs' && running.length > 0 && <span>{running.length} running</span>}
              </button>
            ))}
          {!section && search}
        </nav>
      )}
      <div
        className="qa-hub-body"
        data-detail={(!!selectedEntry && !!selectedSnapshot) || !!selectedRoute || undefined}
      >
        <div className="qa-hub-content">
          {error ? (
            <p role="alert" className="qa-hub-error">
              Could not load linked apps.{' '}
              <button type="button" onClick={retry}>
                Retry
              </button>
            </p>
          ) : !apps.length && !loading ? (
            empty(
              'Bring your apps into QA',
              'Link a repository in Code to see its scans, user flows, and recordings here.',
              { label: 'Open Code', run: () => openCode() },
            )
          ) : (
            <>
              {!!unavailable.length && (
                <details className="qa-hub-load-errors">
                  <summary>
                    {unavailable.length} {unavailable.length === 1 ? 'app has' : 'apps have'}{' '}
                    unavailable evidence
                  </summary>
                  {unavailable.map((snapshot) => (
                    <div key={snapshot.app.repository.id}>
                      <strong>{snapshot.app.repository.name}</strong>
                      {snapshot.errors.map((message, index) => (
                        <p key={index}>{message}</p>
                      ))}
                      <button
                        type="button"
                        className="qa-hub-button"
                        aria-label={`Dismiss unavailable evidence for ${snapshot.app.repository.name}`}
                        onClick={() =>
                          setDismissedEvidence((previous) => [
                            ...new Set([...previous, unavailableEvidenceKey(snapshot)]),
                          ])
                        }
                      >
                        Dismiss
                      </button>
                    </div>
                  ))}
                </details>
              )}
              {dismissedCount > 0 && (
                <button
                  type="button"
                  className="qa-hub-button"
                  onClick={() => {
                    const keys = new Set(allUnavailable.map(unavailableEvidenceKey))
                    setDismissedEvidence((previous) => previous.filter((key) => !keys.has(key)))
                  }}
                >
                  Show {dismissedCount} dismissed {dismissedCount === 1 ? 'warning' : 'warnings'}
                </button>
              )}
              {!!unattached.length && (
                <div className="qa-hub-attach">
                  {unattached.map((snapshot) => (
                    <p key={snapshot.app.repository.id}>
                      {snapshot.app.repository.name} needs a local checkout.
                      <button
                        type="button"
                        onClick={() =>
                          openCode({
                            projectId: snapshot.app.projectId,
                            repositoryId: snapshot.app.repository.id,
                          })
                        }
                      >
                        Open in Code <ChevronRight size={12} aria-hidden />
                      </button>
                    </p>
                  ))}
                </div>
              )}
              {anyLoading && !entries.length ? (
                <div className="qa-hub-skeleton" role="status" aria-label="Loading QA evidence">
                  <span className="sr-only">Loading QA evidence</span>
                  {[1, 2, 3, 4, 5, 6].map((item) => (
                    <div key={item}>
                      <i />
                      <i />
                      <i />
                    </div>
                  ))}
                </div>
              ) : tab === 'overview' ? (
                <>
                  <p className="qa-hub-digest">
                    {snapshots.length} {snapshots.length === 1 ? 'app' : 'apps'}
                    <span>·</span>
                    {issues.length
                      ? `${issues.length} ${issues.length === 1 ? 'finding needs' : 'findings need'} review`
                      : attentionRuns.length
                        ? `${attentionRuns.length} ${attentionRuns.length === 1 ? 'run needs' : 'runs need'} review`
                        : unavailable.length || anyLoading
                          ? 'Review available evidence below'
                          : entries.length
                            ? 'No findings in the latest recorded results'
                            : 'No scans recorded yet'}
                    {blocked > 0 && (
                      <>
                        <span>·</span>
                        {blocked} blocked {blocked === 1 ? 'run' : 'runs'}
                      </>
                    )}
                  </p>
                  <section className="qa-hub-section">
                    <div className="qa-hub-section-title">
                      <h2>Needs attention</h2>
                      {entries.some(
                        (entry) => entry.kind === 'check' || entry.kind === 'report',
                      ) && (
                        <button
                          type="button"
                          onClick={() =>
                            prepare({ appId: activeScope || undefined, mode: 'digest' })
                          }
                        >
                          Review results
                        </button>
                      )}
                      {issues.length > 6 && (
                        <button type="button" onClick={() => changeTab('findings')}>
                          View all {issues.length}
                        </button>
                      )}
                    </div>
                    {issues.length
                      ? issueTable(issues.slice(0, 6))
                      : attentionRuns.length
                        ? entryTable(attentionRuns.slice(0, 6))
                        : empty(
                            unavailable.length
                              ? 'Some evidence is unavailable'
                              : 'No findings to review',
                            'Run a scan or explore a user flow to collect fresh QA evidence.',
                            {
                              label: 'Explore edge cases',
                              run: () =>
                                prepare({ appId: activeScope || undefined, mode: 'exploratory' }),
                            },
                          )}
                  </section>
                  <section className="qa-hub-section">
                    <div className="qa-hub-section-title">
                      <h2>Latest checks</h2>
                      <button type="button" onClick={() => changeTab('runs')}>
                        Run history <ChevronRight size={12} aria-hidden />
                      </button>
                    </div>
                    <table className="qa-hub-table qa-hub-check-matrix">
                      <thead>
                        <tr>
                          <th>App</th>
                          <th>React Doctor</th>
                          <th>Expo Doctor</th>
                          <th>Cloudflare audit</th>
                          <th>Maestro</th>
                        </tr>
                      </thead>
                      <tbody>
                        {snapshots.map((snapshot) => (
                          <tr key={snapshot.app.repository.id}>
                            <td>
                              <strong>{snapshot.app.repository.name}</strong>
                              <small>
                                {snapshot.loading
                                  ? 'Loading…'
                                  : snapshot.status
                                    ? (snapshot.status.branch ?? 'Detached HEAD')
                                    : 'Local checkout unavailable'}
                              </small>
                            </td>
                            {['react-doctor', 'expo-doctor', 'security', 'maestro'].map(
                              (source) => {
                                const entry = scanEntry(snapshot, source)
                                return (
                                  <td key={source}>
                                    <button
                                      type="button"
                                      className="qa-hub-scan-result"
                                      disabled={snapshot.loading}
                                      onClick={() =>
                                        entry
                                          ? selectEntry(entry)
                                          : prepare({
                                              appId: snapshot.app.repository.id,
                                              mode: source,
                                            })
                                      }
                                    >
                                      <span
                                        className="qa-hub-status"
                                        data-state={entry ? entryState(entry) : 'Not run'}
                                      >
                                        {snapshot.loading
                                          ? 'Loading…'
                                          : entry
                                            ? entryState(entry)
                                            : !snapshot.status || !snapshot.environment
                                              ? 'Unavailable'
                                              : source === 'maestro' &&
                                                  !snapshot.maestro?.devices.length
                                                ? 'Needs device'
                                                : 'Not run'}
                                      </span>
                                    </button>
                                  </td>
                                )
                              },
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </section>
                  {!!running.length && (
                    <section className="qa-hub-section">
                      <div className="qa-hub-section-title">
                        <h2>In progress</h2>
                      </div>
                      {entryTable(running)}
                    </section>
                  )}
                </>
              ) : tab === 'findings' ? (
                <section className="qa-hub-section">
                  <div className="qa-hub-section-title">
                    <h2>
                      {visibleIssues.length} {visibleIssues.length === 1 ? 'finding' : 'findings'}
                    </h2>
                  </div>
                  {visibleIssues.length
                    ? issueTable(visibleIssues)
                    : empty(
                        query ? 'No matching findings' : 'No current findings',
                        query
                          ? 'Try another title, app, or scanner.'
                          : 'The latest recorded findings will appear here. Run history keeps earlier results.',
                      )}
                </section>
              ) : tab === 'screens' ? (
                <>
                  <QaScreenMap
                    accountId={accountId}
                    snapshots={snapshots}
                    query={query}
                    selected={selection?.kind === 'route' ? selection.key : undefined}
                    select={(key) => choose({ kind: 'route', key })}
                    probe={setProbing}
                  />
                  {entries.some((entry) => entry.kind === 'screen') && (
                    <section className="qa-hub-section">
                      <div className="qa-hub-section-title">
                        <h2>Screen captures</h2>
                        <button
                          type="button"
                          onClick={() =>
                            prepare({ appId: activeScope || undefined, mode: 'screens' })
                          }
                        >
                          Capture screens
                        </button>
                      </div>
                      <QaScreens
                        accountId={accountId}
                        entries={entries}
                        query={query}
                        appName={appName}
                        select={selectEntry}
                      />
                    </section>
                  )}
                </>
              ) : tab === 'workflows' ? (
                <>
                  <section className="qa-hub-section">
                    <div className="qa-hub-section-title">
                      <h2>User flows</h2>
                      <button
                        type="button"
                        onClick={() => prepare({ appId: activeScope || undefined, mode: 'flows' })}
                      >
                        <Plus size={12} aria-hidden />
                        Discover flows
                      </button>
                    </div>
                    {flowEntries.length ? (
                      <table className="qa-hub-table qa-hub-flows">
                        <thead>
                          <tr>
                            <th>Flow</th>
                            <th>App</th>
                            <th>Maestro test</th>
                            <th>
                              <span className="sr-only">Actions</span>
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {flowEntries.map((entry) => {
                            const snapshot = snapshots.find(
                              (item) => item.app.repository.id === entry.appId,
                            )!
                            const result = flowTestResult(snapshot, entry.value)
                            const hasTest = !!entry.value.maestro?.files.length
                            return (
                              <tr
                                key={entry.key}
                                data-selected={selectedEntry?.key === entry.key || undefined}
                              >
                                <td>
                                  <button
                                    type="button"
                                    className="qa-hub-row-title"
                                    onClick={() => selectEntry(entry)}
                                  >
                                    <span>{entry.title}</span>
                                    <small>
                                      {entry.value.platform}
                                      {entry.value.recording ? ' · Video' : ''}
                                    </small>
                                  </button>
                                </td>
                                <td>{appName(entry.appId)}</td>
                                <td>
                                  <span className="qa-hub-status" data-state={result.state}>
                                    {result.label}
                                  </span>
                                  <small>
                                    {entry.value.maestro?.files.length
                                      ? `${entry.value.maestro.files.length} YAML ${entry.value.maestro.files.length === 1 ? 'flow' : 'flows'}`
                                      : 'Documentation only'}
                                  </small>
                                </td>
                                <td>
                                  <button
                                    type="button"
                                    className="qa-hub-button"
                                    onClick={() =>
                                      prepare({
                                        appId: entry.appId,
                                        mode: hasTest ? 'maestro' : 'maestro-test',
                                        flowId: entry.value.id,
                                      })
                                    }
                                  >
                                    {hasTest ? (
                                      <>
                                        <Play size={12} aria-hidden />
                                        Run
                                      </>
                                    ) : (
                                      'Create test'
                                    )}
                                  </button>
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    ) : (
                      empty(
                        query
                          ? 'No matching user flows'
                          : 'Discover what people can do in this app',
                        'Codex can inspect the app, document its journeys, and link repeatable Maestro tests.',
                        {
                          label: 'Discover user flows',
                          run: () => prepare({ appId: activeScope || undefined, mode: 'flows' }),
                        },
                      )
                    )}
                  </section>
                  {snapshots.some((snapshot) => snapshot.maestro?.scripts.length) && (
                    <section className="qa-hub-section">
                      <div className="qa-hub-section-title">
                        <h2>Maestro tests</h2>
                        <button
                          type="button"
                          onClick={() =>
                            prepare({ appId: activeScope || undefined, mode: 'maestro' })
                          }
                        >
                          Run tests <Play size={12} aria-hidden />
                        </button>
                      </div>
                      <table className="qa-hub-table">
                        <thead>
                          <tr>
                            <th>Test</th>
                            <th>App</th>
                            <th>User flow</th>
                          </tr>
                        </thead>
                        <tbody>
                          {snapshots.flatMap((snapshot) =>
                            (snapshot.maestro?.scripts ?? [])
                              .filter((script) =>
                                matching(
                                  `${script.name} ${script.file} ${snapshot.app.repository.name}`,
                                ),
                              )
                              .map((script) => {
                                const linked = snapshot.catalog?.flows.find((flow) =>
                                  flow.maestro?.files.includes(script.file),
                                )
                                return (
                                  <tr key={`${snapshot.app.repository.id}:${script.file}`}>
                                    <td>
                                      <strong>{script.name}</strong>
                                      <small>{script.file}</small>
                                    </td>
                                    <td>{snapshot.app.repository.name}</td>
                                    <td>{linked?.title ?? 'Not linked yet'}</td>
                                  </tr>
                                )
                              }),
                          )}
                        </tbody>
                      </table>
                    </section>
                  )}
                  {entries.some((entry) => entry.kind === 'exploration') && (
                    <section className="qa-hub-section">
                      <div className="qa-hub-section-title">
                        <h2>Exploratory sessions</h2>
                        <button
                          type="button"
                          onClick={() =>
                            prepare({ appId: activeScope || undefined, mode: 'exploratory' })
                          }
                        >
                          Explore edge cases
                        </button>
                      </div>
                      {entryTable(
                        entries.filter(
                          (entry) =>
                            entry.kind === 'exploration' &&
                            matching(`${entry.title} ${appName(entry.appId)}`),
                        ),
                      )}
                    </section>
                  )}
                  {snapshots.some((snapshot) => snapshot.environment?.features.length) && (
                    <details className="qa-hub-inventory">
                      <summary>Feature inventory</summary>
                      {snapshots.map((snapshot) => (
                        <div key={snapshot.app.repository.id}>
                          <h3>{snapshot.app.repository.name}</h3>
                          {snapshot.environment?.features.map((feature) => (
                            <p key={feature.id}>
                              <strong>{feature.name}</strong>
                              <span>
                                {feature.unit.length} unit mappings · {feature.e2e.length} browser
                                mappings
                              </span>
                            </p>
                          ))}
                        </div>
                      ))}
                    </details>
                  )}
                </>
              ) : (
                <section className="qa-hub-section">
                  <div className="qa-hub-section-title">
                    <h2>Run history</h2>
                    <button
                      type="button"
                      disabled={!clearableRuns.length}
                      title="Clear completed runs matching the current app and search from this history list. Findings and evidence are preserved."
                      onClick={clearHistory}
                    >
                      Clear history
                    </button>
                  </div>
                  {historyNotice && <p role="status">{historyNotice}</p>}
                  {clearedInScope && (
                    <button
                      type="button"
                      className="qa-hub-button"
                      onClick={() => {
                        const keys = new Set(runs.map(runHistoryKey))
                        setClearedHistory((previous) => previous.filter((key) => !keys.has(key)))
                        setHistoryNotice('Run history restored.')
                      }}
                    >
                      Restore cleared history
                    </button>
                  )}
                  {visibleRuns.length ? (
                    <>
                      {entryTable(visibleRuns.slice(0, limit))}
                      {visibleRuns.length > limit && (
                        <button
                          type="button"
                          className="qa-hub-button qa-hub-more"
                          onClick={() => setLimit((value) => value + 50)}
                        >
                          Show more runs
                        </button>
                      )}
                    </>
                  ) : (
                    empty(
                      query
                        ? 'No matching runs'
                        : clearedInScope
                          ? 'History cleared'
                          : 'No runs recorded yet',
                      query
                        ? 'Try another app, scanner, or branch.'
                        : clearedInScope
                          ? 'New runs will appear here. You can restore cleared history at any time.'
                          : 'Start a scan, run a Maestro test, or explore a flow. Its progress and results will stay here.',
                    )
                  )}
                </section>
              )}
            </>
          )}
        </div>
        {selectedRoute && (
          <aside ref={panel} tabIndex={-1} className="qa-hub-detail" aria-label="Screen details">
            <QaScreenDetails
              key={selection!.key}
              snapshot={selectedRoute.snapshot}
              screen={selectedRoute.screen}
              select={(id) =>
                setSelection({
                  kind: 'route',
                  key: screenKey(selectedRoute.snapshot, { id }),
                })
              }
              prepare={prepare}
              close={closeDetails}
            />
          </aside>
        )}
        {selectedEntry && selectedSnapshot && (
          <aside
            ref={panel}
            tabIndex={-1}
            className="qa-hub-detail"
            aria-label={selectedIssue ? 'Finding details' : 'QA run details'}
          >
            <header className="qa-hub-detail-heading">
              <span className="qa-hub-app-label">
                <GitBranch size={12} aria-hidden />
                {selectedSnapshot.app.repository.name}
              </span>
              <IconButton label="Close QA details" onClick={closeDetails}>
                <X size={16} aria-hidden />
              </IconButton>
              <h2>{selectedIssue?.title ?? selectedEntry.title}</h2>
              <p>
                {date(selectedEntry.updatedAt)}
                {selectedEntry.branch ? ` · ${selectedEntry.branch}` : ''}
              </p>
              {selectedEntry.commit &&
                selectedSnapshot.status?.head &&
                selectedEntry.commit !== selectedSnapshot.status.head && (
                  <p className="qa-hub-revision-note">
                    Recorded on a different revision: {selectedEntry.commit.slice(0, 8)}
                  </p>
                )}
            </header>
            <div className="qa-hub-detail-body">
              {selectedIssue ? (
                <QaIssueDetails
                  key={selectedIssue.key}
                  issue={selectedIssue}
                  snapshot={selectedSnapshot}
                />
              ) : (
                <QaEntryDetails
                  key={selectedEntry.key}
                  entry={selectedEntry}
                  snapshot={selectedSnapshot}
                  prepare={prepare}
                  selectIssue={selectIssue}
                  refresh={() => portfolio.refresh(true)}
                  openCode={() =>
                    openCode({
                      projectId: selectedSnapshot.app.projectId,
                      repositoryId: selectedSnapshot.app.repository.id,
                    })
                  }
                />
              )}
            </div>
            {selectedIssue && (
              <QaIssueAction issue={selectedIssue} snapshot={selectedSnapshot} prepare={prepare} />
            )}
          </aside>
        )}
      </div>
      {probing !== null && (
        <QaProbe
          initialApp={probing}
          snapshots={portfolio.snapshots.filter((item) =>
            item.scan?.screens.some((screen) => !screen.app),
          )}
          close={() => setProbing(null)}
          started={async (appId, runId) => {
            setProbing(null)
            if (activeScope && activeScope !== appId) setScope(appId)
            setTab('runs')
            await portfolio.refresh(true)
            setSelection({ kind: 'entry', key: JSON.stringify([appId, 'check', runId]) })
          }}
        />
      )}
      {newRun && (
        <QaNewRun
          request={newRun}
          snapshots={portfolio.snapshots}
          close={() => setNewRun(null)}
          completed={async (appId, kind, id) => {
            if (activeScope && activeScope !== appId) setScope(appId)
            setTab('runs')
            await portfolio.refresh(true)
            setSelection({ kind: 'entry', key: JSON.stringify([appId, kind, id]) })
          }}
        />
      )}
    </section>
  )
}
