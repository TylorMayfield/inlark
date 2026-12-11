import type {
  ApplicationFlow,
  ExploratorySession,
  FlowRecording,
  RepositoryFlows as Catalog,
  RepositoryTaskDraft,
} from '@inlark/core'
import { IconButton } from '@inlark/ui'
import {
  AlertCircle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  GitBranch,
  Play,
  RefreshCw,
  Search,
  Shuffle,
} from '@inlark/ui/icons'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useRepositoryCache, useRepositoryServices } from '../runtime'
import { repositoryButton, repositoryError } from '../presentation'
import { stringPreference, useRepositoryPreference } from '../useRepositoryPreference'
import { discoverFlowsTask, exploratoryTestingTask } from './flow-tasks'
import './testing.css'
import './flows.css'

type Mode = 'flows' | 'explorations'
const modePreference = (value: unknown): value is Mode =>
  value === 'flows' || value === 'explorations'
const date = (value: string) => new Date(value).toLocaleString()
const labels = {
  discovered: 'Found',
  verified: 'Verified',
  blocked: 'Blocked',
  completed: 'Completed',
}

function Recording({
  repositoryId,
  kind,
  entryId,
  recording,
}: {
  repositoryId: string
  kind: 'flow' | 'exploration'
  entryId: string
  recording: FlowRecording | null
}) {
  const services = useRepositoryServices()
  const [source, setSource] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  async function load() {
    setBusy(true)
    setError('')
    try {
      const value = await services.flows.video(repositoryId, kind, entryId)
      if (alive.current) setSource(value)
    } catch (cause) {
      if (alive.current) setError(repositoryError(cause, 'Could not load this recording.'))
    } finally {
      if (alive.current) setBusy(false)
    }
  }
  if (!recording) return null
  return (
    <section className="flow-recording" aria-label="Flow recording">
      {source ? (
        <video
          controls
          playsInline
          preload="metadata"
          src={source}
          aria-label="Recorded app interactions"
          onError={() => {
            setSource('')
            setError(
              'This video could not be played. Ask Codex to export H.264 MP4 or WebM for this platform.',
            )
          }}
        />
      ) : (
        <div className="flow-recording-placeholder">
          <Play size={22} strokeWidth={1.5} aria-hidden />
          <strong>{recording ? 'Watch the flow' : 'No recording yet'}</strong>
          <p>
            {recording
              ? 'Play the actual app interactions alongside the documented steps.'
              : 'Documentation is available below. A recording needs a supported browser or device runtime.'}
          </p>
          {recording && (
            <button
              type="button"
              className={repositoryButton}
              disabled={busy}
              onClick={() => void load()}
            >
              {busy ? 'Loading recording…' : error ? 'Retry recording' : 'Load recording'}
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="flow-recording-error">
          {error}
        </p>
      )}
      {recording && (
        <p className="flow-recording-caption">
          Recorded {date(recording.capturedAt)} <span title={recording.file}>{recording.file}</span>
        </p>
      )}
    </section>
  )
}

function Metadata({
  entry,
  head,
}: {
  entry: ApplicationFlow | ExploratorySession
  head: string | null
}) {
  return (
    <div className="flow-metadata">
      <span className="flow-status" data-state={entry.status}>
        {labels[entry.status]}
      </span>
      <span className="flow-platform" title={entry.platform}>
        {entry.platform}
      </span>
      <span
        title={`${entry.sourceCommit} · updated ${date(entry.updatedAt)}`}
        data-stale={
          !!head && entry.sourceCommit !== 'unknown' && entry.sourceCommit !== head
            ? 'true'
            : undefined
        }
      >
        <GitBranch size={12} aria-hidden /> {entry.sourceCommit.slice(0, 7)}
        {head && entry.sourceCommit !== 'unknown' && entry.sourceCommit !== head && ' · older'}
      </span>
    </div>
  )
}

function FlowDetail({
  flow,
  explore,
  after,
}: {
  flow: ApplicationFlow
  explore: () => void
  after: ReactNode
}) {
  return (
    <>
      <div className="flow-detail-title">
        <div>
          <h3>{flow.title}</h3>
          <p>{flow.goal}</p>
        </div>
        <button type="button" className={repositoryButton} onClick={explore}>
          <Shuffle size={13} aria-hidden />
          Explore this flow
        </button>
      </div>
      {after}
      {!!flow.preconditions.length && (
        <section className="flow-document-section">
          <h4>Before you start</h4>
          <ul>
            {flow.preconditions.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        </section>
      )}
      <section className="flow-document-section">
        <h4>Steps</h4>
        <ol className="flow-steps">
          {flow.steps.map((step, i) => (
            <li key={i}>
              <details>
                <summary>
                  <span aria-hidden>{i + 1}</span>
                  <strong>{step.action}</strong>
                  <ChevronDown size={13} aria-hidden />
                </summary>
                <p>
                  <em>Expected:</em> {step.expected}
                </p>
              </details>
            </li>
          ))}
        </ol>
      </section>
      {flow.notes && (
        <section className="flow-document-section">
          <h4>Evidence & limitations</h4>
          <p className="flow-prose">{flow.notes}</p>
        </section>
      )}
    </>
  )
}

function ExplorationDetail({
  session,
  flows,
  selectFlow,
  after,
}: {
  session: ExploratorySession
  flows: ApplicationFlow[]
  selectFlow: (id: string) => void
  after: ReactNode
}) {
  return (
    <>
      <div className="flow-detail-title">
        <div>
          <h3>{session.title}</h3>
          <p>{session.charter}</p>
        </div>
      </div>
      {after}
      <section className="flow-document-section">
        <h4>Session notes</h4>
        <p className="flow-prose">{session.summary}</p>
      </section>
      {!!session.flowIds.length && (
        <section className="flow-document-section">
          <h4>Related flows</h4>
          <div className="flow-related">
            {session.flowIds.map((id) => {
              const flow = flows.find((f) => f.id === id)
              return flow ? (
                <button
                  type="button"
                  className={repositoryButton}
                  key={id}
                  onClick={() => selectFlow(id)}
                >
                  {flow.title}
                </button>
              ) : (
                <span key={id}>{id} · unavailable</span>
              )
            })}
          </div>
        </section>
      )}
      <section className="flow-document-section">
        <h4>
          Findings <span>{session.findings.length}</span>
        </h4>
        {session.findings.length ? (
          <div className="flow-findings">
            {session.findings.map((finding) => (
              <details key={finding.id} className="flow-finding">
                <summary>
                  <AlertCircle size={14} aria-hidden />
                  <strong>{finding.title}</strong>
                  <span className="flow-severity" data-severity={finding.severity}>
                    {finding.severity}
                  </span>
                </summary>
                <div>
                  <p className="flow-help">{finding.reproducibility}</p>
                  <ol>
                    {finding.steps.map((step, i) => (
                      <li key={i}>{step}</li>
                    ))}
                  </ol>
                  <dl>
                    <dt>Expected</dt>
                    <dd>{finding.expected}</dd>
                    <dt>Actual</dt>
                    <dd>{finding.actual}</dd>
                  </dl>
                </div>
              </details>
            ))}
          </div>
        ) : (
          <p className="flow-help">No findings recorded.</p>
        )}
      </section>
      <section className="flow-document-section">
        <h4>
          Experiments <span>{session.cases.length}</span>
        </h4>
        {session.cases.length ? (
          <ul className="flow-experiments">
            {session.cases.map((item, i) => (
              <li key={i}>
                <div>
                  <strong>{item.title}</strong>
                  <span className="flow-status" data-state={item.outcome}>
                    {item.outcome}
                  </span>
                </div>
                <p>{item.notes}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="flow-help">
            No experiments were executed. See the session notes for blockers.
          </p>
        )}
      </section>
    </>
  )
}

export function RepositoryFlows({
  repositoryId,
  head,
  prepareTask,
  initialMode,
  openFlows,
}: {
  repositoryId: string
  head: string | null
  prepareTask: (draft: RepositoryTaskDraft) => void
  initialMode?: Mode
  openFlows?: () => void
}) {
  const services = useRepositoryServices()
  const cache = useRepositoryCache()
  const [mode, setMode] = useRepositoryPreference(
    repositoryId,
    'flow-mode',
    'flows' as Mode,
    modePreference,
  )
  const [selection, setSelection] = useRepositoryPreference(
    repositoryId,
    'flow-selection',
    '',
    stringPreference,
  )
  useEffect(() => {
    if (initialMode) setMode(initialMode)
  }, [initialMode, repositoryId, setMode])
  const [query, setQuery] = useRepositoryPreference(
    repositoryId,
    'flow-query',
    '',
    stringPreference,
  )
  const [resource, setResource] = useState<{ repositoryId: string; data: Catalog } | undefined>(
    () => {
      const data = cache.peek<Catalog>(repositoryId, 'flows')
      return data ? { repositoryId, data } : undefined
    },
  )
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)
  const data = resource?.repositoryId === repositoryId ? resource.data : undefined
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    void (async () => {
      if (revision) await cache.invalidate(repositoryId, 'flows')
      return services.flows.list(repositoryId)
    })()
      .then((data) => {
        if (!cancelled) setResource({ repositoryId, data })
      })
      .catch((cause) => {
        if (!cancelled) setError(repositoryError(cause, 'Could not read application flows.'))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [repositoryId, services, cache, revision])
  const rows =
    (mode === 'flows' ? data?.flows : data?.explorations)?.filter((entry) =>
      `${entry.title} ${entry.platform} ${entry.status} ${'goal' in entry ? entry.goal : entry.charter}`
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    ) ?? []
  const selected = rows.find((entry) => `${mode}:${entry.id}` === selection)
  const flow = selected && 'goal' in selected ? selected : undefined
  const session = selected && 'charter' in selected ? selected : undefined
  const refreshButton = (
    <IconButton
      label="Refresh application flows"
      disabled={loading}
      onClick={() => setRevision((v) => v + 1)}
    >
      <RefreshCw size={14} aria-hidden />
    </IconButton>
  )
  if (data && selected)
    return (
      <section className="flows-workspace" aria-label="Flow details">
        <article className="flow-detail">
          <button type="button" className="flow-back" onClick={() => setSelection('')}>
            <ArrowLeft size={13} aria-hidden />
            {mode === 'flows' ? 'Flows' : 'Sessions'}
          </button>
          {(() => {
            const after = (
              <>
                <Metadata entry={selected} head={head} />
                <Recording
                  key={`${repositoryId}:${mode}:${selected.id}:${selected.recording?.file}:${selected.recording?.capturedAt}:${revision}`}
                  repositoryId={repositoryId}
                  kind={mode === 'flows' ? 'flow' : 'exploration'}
                  entryId={selected.id}
                  recording={selected.recording}
                />
              </>
            )
            return flow ? (
              <FlowDetail
                flow={flow}
                after={after}
                explore={() => prepareTask(exploratoryTestingTask(flow.id))}
              />
            ) : session ? (
              <ExplorationDetail
                session={session}
                flows={data.flows}
                after={after}
                selectFlow={(id) => {
                  setQuery('')
                  setSelection(`flows:${id}`)
                  setMode('flows')
                  openFlows?.()
                }}
              />
            ) : null
          })()}
        </article>
      </section>
    )
  return (
    <section className="flows-workspace" aria-label="Application flows and exploratory testing">
      <div className="flows-toolbar">
        {!initialMode && (
          <div className="checks-subtabs" aria-label="Flow views">
            <button type="button" aria-pressed={mode === 'flows'} onClick={() => setMode('flows')}>
              Flows <span>{data?.flows.length ?? '—'}</span>
            </button>
            <button
              type="button"
              aria-pressed={mode === 'explorations'}
              onClick={() => setMode('explorations')}
            >
              Sessions <span>{data?.explorations.length ?? '—'}</span>
            </button>
          </div>
        )}
        <label className="input-group checks-search">
          <Search size={13} aria-hidden />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={mode === 'flows' ? 'Find a flow…' : 'Find a session…'}
            aria-label="Find a flow or exploratory session"
          />
        </label>
        <div className="flows-toolbar-actions">
          {mode === 'flows' && refreshButton}
          <button
            type="button"
            className={
              mode === 'flows'
                ? repositoryButton
                : repositoryButton + ' bg-primary-solid text-white'
            }
            onClick={() => prepareTask(exploratoryTestingTask())}
          >
            <Shuffle size={13} aria-hidden />
            Explore edge cases
          </button>
          {mode === 'flows' && (
            <button
              type="button"
              className={repositoryButton + ' bg-primary-solid text-white'}
              onClick={() => prepareTask(discoverFlowsTask())}
            >
              <Play size={13} aria-hidden />
              Find flows
            </button>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="checks-error">
          {error}{' '}
          <button type="button" onClick={() => setRevision((v) => v + 1)}>
            Try again
          </button>
        </p>
      )}
      {data?.warnings.map((warning, i) => (
        <p className="checks-notice" key={i}>
          {warning}
        </p>
      ))}
      {data && error && (
        <p className="checks-notice">
          Showing the last loaded report. Refresh to read current files.
        </p>
      )}
      {loading && !data ? (
        <div className="checks-loading" role="status" aria-label="Loading application flows">
          <div />
          <div />
          <div />
        </div>
      ) : data && rows.length ? (
        <ul className="flow-list" aria-label={mode === 'flows' ? 'Flows' : 'Exploratory sessions'}>
          {rows.map((entry) => (
            <li key={entry.id}>
              <button
                type="button"
                className="flow-row"
                onClick={() => setSelection(`${mode}:${entry.id}`)}
              >
                <span className="flow-row-title">{entry.title}</span>
                <span className="flow-row-meta">
                  {entry.recording && <Play size={11} aria-label="Has recording" />}
                  {'steps' in entry
                    ? `${entry.steps.length} ${entry.steps.length === 1 ? 'step' : 'steps'}`
                    : `${entry.findings.length} ${entry.findings.length === 1 ? 'finding' : 'findings'}`}
                </span>
                <span className="flow-row-state" data-state={entry.status}>
                  {labels[entry.status]}
                </span>
                <ChevronRight size={14} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        data && (
          <div className="checks-empty flows-empty">
            <GitBranch size={30} strokeWidth={1.2} aria-hidden />
            <h3>
              {query.trim() ? 'No matches' : mode === 'flows' ? 'No flows yet' : 'No sessions yet'}
            </h3>
            <p>
              {query.trim()
                ? 'Try another search, or clear it to see everything.'
                : mode === 'flows'
                  ? 'Find the main journeys in your app, with each step written down.'
                  : 'Try unusual inputs and interruptions. Anything that breaks shows up here.'}
            </p>
            {query.trim() ? (
              <button type="button" onClick={() => setQuery('')}>
                Clear search
              </button>
            ) : (
              <button
                type="button"
                className={repositoryButton}
                onClick={() =>
                  prepareTask(mode === 'flows' ? discoverFlowsTask() : exploratoryTestingTask())
                }
              >
                {mode === 'flows' ? 'Find flows' : 'Explore edge cases'}
              </button>
            )}
          </div>
        )
      )}
    </section>
  )
}
