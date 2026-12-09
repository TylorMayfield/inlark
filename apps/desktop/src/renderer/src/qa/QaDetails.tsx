import type { RepositoryTaskDraft } from '@inlark/core'
import { FileImage, Play, Square } from '@inlark/ui/icons'
import { useState } from 'react'
import { useRepositoryServices } from '../repositories/runtime'
import { useRepositoryTasks } from '../repositories/useRepositoryTasks'
import { TaskConversation } from '../repositories/TaskConversation'
import { TaskText } from '../repositories/TaskText'
import { checkActive } from '../repositories/testing/model'
import {
  entryEvidence,
  entryIssues,
  entryState,
  entrySummary,
  fixIssueTask,
  type QaEntry,
  type QaIssue,
  type QaSnapshot,
} from '../repositories/testing/qa-hub-model'
import { RunResults } from '../repositories/testing/RunResults'
import { repositoryError } from '../repositories/presentation'
import { QaEvidence } from './QaEvidence'
import type { QaRunRequest } from './QaNewRun'
import { QaScanSettings } from './QaScanSettings'
import '../repositories/repository-tasks.css'
import '../repositories/testing/testing.css'

export function EvidenceLabel({ issue }: { issue: QaIssue }) {
  if (!issue.evidence.length) return null
  const video = issue.evidence.some((item) => item.kind === 'video')
  const Icon = video ? Play : FileImage
  return (
    <span className="qa-hub-evidence-label">
      <Icon size={12} aria-hidden />
      {video ? 'Video' : 'Screenshot'}
    </span>
  )
}

export function QaIssueDetails({ issue, snapshot }: { issue: QaIssue; snapshot: QaSnapshot }) {
  return (
    <>
      <div className="qa-hub-detail-meta">
        <span className="qa-hub-status" data-state={issue.state}>
          {issue.state}
        </span>
        {issue.severity && <span>{issue.severity}</span>}
        <span>{issue.source}</span>
        {issue.entry.kind === 'check' && issue.entry.value.maestro && (
          <span>
            {issue.entry.value.maestro.platform === 'ios'
              ? 'iOS'
              : issue.entry.value.maestro.platform === 'android'
                ? 'Android'
                : 'Platform not recorded'}{' '}
            · {issue.entry.value.maestro.deviceId}
          </span>
        )}
      </div>
      {issue.file && (
        <p className="qa-hub-help">
          <code>{issue.file}</code>
        </p>
      )}
      <p className="qa-hub-prose">{issue.detail}</p>
      <QaEvidence repositoryId={snapshot.app.repository.id} items={issue.evidence} />
      {!!issue.steps?.length && (
        <section className="qa-hub-detail-section">
          <h3>Reproduction</h3>
          <ol>
            {issue.steps.map((step, index) => (
              <li key={index}>{step}</li>
            ))}
          </ol>
        </section>
      )}
      {issue.expected && (
        <section className="qa-hub-detail-section">
          <h3>Expected</h3>
          <p>{issue.expected}</p>
        </section>
      )}
      {issue.actual && issue.steps && (
        <section className="qa-hub-detail-section">
          <h3>Observed</h3>
          <p>{issue.actual}</p>
        </section>
      )}
    </>
  )
}

export function QaIssueAction({
  issue,
  snapshot,
  prepare,
}: {
  issue: QaIssue
  snapshot: QaSnapshot
  prepare: (request: QaRunRequest) => void
}) {
  return issue.state !== 'Rejected' ? (
    <footer className="qa-hub-detail-actions qa-hub-issue-action">
      <button
        type="button"
        className="qa-hub-primary"
        disabled={!snapshot.status}
        onClick={() => prepare({ appId: snapshot.app.repository.id, draft: fixIssueTask(issue) })}
      >
        {['Needs validation', 'Unconfirmed', 'Intermittent'].includes(issue.state)
          ? 'Investigate finding'
          : 'Create fix task'}
      </button>
    </footer>
  ) : null
}

function QaTaskDetails({
  entry,
  snapshot,
  openCode,
}: {
  entry: Extract<QaEntry, { kind: 'task' }>
  snapshot: QaSnapshot
  openCode: () => void
}) {
  const controller = useRepositoryTasks(entry.appId)
  const task = controller.tasks?.find((item) => item.id === entry.value.id) ?? entry.value
  return snapshot.status ? (
    <TaskConversation
      task={task}
      status={snapshot.status}
      controller={controller}
      reviewChanges={openCode}
    />
  ) : (
    <div className="qa-hub-detail-section">
      <TaskText text={task.result || 'Open the local checkout in Code to continue this task.'} />
      <button type="button" className="qa-hub-button" onClick={openCode}>
        Open in Code
      </button>
    </div>
  )
}

export function QaEntryDetails({
  entry,
  snapshot,
  prepare,
  selectIssue,
  refresh,
  openCode,
}: {
  entry: QaEntry
  snapshot: QaSnapshot
  prepare: (request: QaRunRequest) => void
  selectIssue: (issue: QaIssue) => void
  refresh: () => Promise<void>
  openCode: () => void
}) {
  const services = useRepositoryServices()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const issues = entryIssues(entry)
  async function stop() {
    if (entry.kind !== 'check') return
    setBusy(true)
    setError('')
    try {
      await services.checks.cancel(entry.appId, entry.value.id)
      await refresh()
    } catch (cause) {
      setError(repositoryError(cause, 'Could not stop this run. Refresh and try again.'))
    } finally {
      setBusy(false)
    }
  }
  if (entry.kind === 'task')
    return <QaTaskDetails entry={entry} snapshot={snapshot} openCode={openCode} />
  return (
    <>
      <div className="qa-hub-detail-meta">
        <span className="qa-hub-status" data-state={entryState(entry)}>
          {entryState(entry)}
        </span>
        <span>{entry.source}</span>
        {entry.kind === 'check' && entry.value.maestro && (
          <span>{entry.value.maestro.deviceId}</span>
        )}
      </div>
      <p className="qa-hub-prose">{entrySummary(entry)}</p>
      <QaEvidence repositoryId={entry.appId} items={entryEvidence(entry)} />
      {entry.kind === 'check' ? (
        <>
          <div className="qa-hub-detail-actions">
            {!entry.value.maestro && <QaScanSettings snapshot={snapshot} refresh={refresh} />}
            {checkActive(entry.state) ? (
              <button
                type="button"
                className="qa-hub-button"
                disabled={busy || entry.state === 'cancelling'}
                onClick={() => void stop()}
              >
                <Square size={12} aria-hidden />
                {entry.state === 'cancelling' ? 'Stopping…' : 'Stop run'}
              </button>
            ) : entry.value.maestro?.probe ? (
              <p className="qa-hub-help">Start another probe run from Screens.</p>
            ) : (
              <button
                type="button"
                className="qa-hub-button"
                disabled={!snapshot.status}
                onClick={() =>
                  prepare({
                    appId: entry.appId,
                    mode: entry.value.maestro ? 'maestro' : `check:${entry.value.profile.id}`,
                    ...(entry.value.maestro
                      ? { files: entry.value.maestro.files, deviceId: entry.value.maestro.deviceId }
                      : {}),
                    ...(entry.value.maestro?.flowId ? { flowId: entry.value.maestro.flowId } : {}),
                  })
                }
              >
                Run again
              </button>
            )}
          </div>
          <RunResults
            key={entry.key}
            run={entry.value}
            runs={snapshot.runs}
            features={snapshot.environment?.features ?? []}
            prepareTask={(draft: RepositoryTaskDraft) => prepare({ appId: entry.appId, draft })}
            compact
          />
        </>
      ) : entry.kind === 'flow' ? (
        <>
          <section className="qa-hub-detail-section">
            <h3>Maestro tests</h3>
            {entry.value.maestro?.files.length ? (
              <ul className="qa-hub-code-list">
                {entry.value.maestro.files.map((file) => (
                  <li key={file}>
                    <code>{file}</code>
                  </li>
                ))}
              </ul>
            ) : (
              <p>This journey has no linked Maestro test yet.</p>
            )}
            <div className="qa-hub-detail-actions">
              <button
                type="button"
                className="qa-hub-primary"
                onClick={() =>
                  prepare({
                    appId: entry.appId,
                    mode: entry.value.maestro?.files.length ? 'maestro' : 'maestro-test',
                    flowId: entry.value.id,
                  })
                }
              >
                {entry.value.maestro?.files.length ? 'Run Maestro' : 'Create Maestro test'}
              </button>
              <button
                type="button"
                className="qa-hub-button"
                onClick={() =>
                  prepare({ appId: entry.appId, mode: 'exploratory', flowId: entry.value.id })
                }
              >
                Explore edge cases
              </button>
            </div>
          </section>
          {!!entry.value.preconditions.length && (
            <section className="qa-hub-detail-section">
              <h3>Before you start</h3>
              <ul>
                {entry.value.preconditions.map((item, index) => (
                  <li key={index}>{item}</li>
                ))}
              </ul>
            </section>
          )}
          <section className="qa-hub-detail-section">
            <h3>Documented steps</h3>
            <ol>
              {entry.value.steps.map((step, index) => (
                <li key={index}>
                  <strong>{step.action}</strong>
                  <p>{step.expected}</p>
                </li>
              ))}
            </ol>
          </section>
          {entry.value.notes && (
            <section className="qa-hub-detail-section">
              <h3>Evidence & limitations</h3>
              <p>{entry.value.notes}</p>
            </section>
          )}
        </>
      ) : entry.kind === 'exploration' ? (
        <>
          <section className="qa-hub-detail-section">
            <h3>Session charter</h3>
            <p>{entry.value.charter}</p>
          </section>
          {!!entry.value.cases.length && (
            <section className="qa-hub-detail-section">
              <h3>Experiments</h3>
              <ul className="qa-hub-experiments">
                {entry.value.cases.map((item, index) => (
                  <li key={index}>
                    <strong>{item.title}</strong>
                    <span className="qa-hub-status" data-state={item.outcome}>
                      {item.outcome}
                    </span>
                    <p>{item.notes}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      ) : entry.kind === 'scan' ? null : entry.kind === 'report' ? (
        <section className="qa-hub-detail-section">
          <h3>Runtime</h3>
          <p>{entry.value.runtime}</p>
          {entry.value.checks && (
            <p>
              {entry.value.checks.passed} passed · {entry.value.checks.failed} failed ·{' '}
              {entry.value.checks.skipped} skipped
            </p>
          )}
        </section>
      ) : (
        <section className="qa-hub-detail-section">
          <h3>Capture</h3>
          <p>
            {entry.value.route} · {entry.value.deviceType ?? 'Device not recorded'}
          </p>
          <code>{entry.value.file}</code>
        </section>
      )}
      {!!issues.length && (
        <section className="qa-hub-detail-section">
          <h3>
            Findings <span className="qa-hub-count">{issues.length}</span>
          </h3>
          <div className="qa-hub-panel-findings">
            {issues.map((issue) => (
              <button type="button" key={issue.key} onClick={() => selectIssue(issue)}>
                <strong>{issue.title}</strong>
                <span className="qa-hub-status" data-state={issue.state}>
                  {issue.state}
                </span>
                <EvidenceLabel issue={issue} />
              </button>
            ))}
          </div>
        </section>
      )}
      {error && (
        <p role="alert" className="qa-hub-error">
          {error}
        </p>
      )}
    </>
  )
}
