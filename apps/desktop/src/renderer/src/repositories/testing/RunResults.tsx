import type { CheckRun, FeatureTestMapping, RepositoryTaskDraft } from '@inlark/core'
import { Check, Search, X } from '@inlark/ui/icons'
import { useState } from 'react'
import { checkActive, elapsed, runState } from './model'
import { CoverageViewer } from './CoverageViewer'
import { useRepositoryPreference, stringPreference } from '../useRepositoryPreference'
import { MaestroRunProgress } from './MaestroRunProgress'

export function RunResults({
  run,
  runs,
  features,
  prepareTask,
  compact = false,
}: {
  run: CheckRun
  runs: CheckRun[]
  features: FeatureTestMapping[]
  prepareTask: (draft: RepositoryTaskDraft) => void
  compact?: boolean
}) {
  const [tab, setTab] = useRepositoryPreference<'results' | 'output' | 'coverage'>(
    run.repositoryId,
    'result-tab',
    'results',
    (v): v is 'results' | 'output' | 'coverage' =>
      typeof v === 'string' && ['results', 'output', 'coverage'].includes(v),
  )
  const [filter, setFilter] = useRepositoryPreference<'all' | 'failed'>(
    run.repositoryId,
    'result-filter',
    'all',
    (v): v is 'all' | 'failed' => v === 'all' || v === 'failed',
  )
  const [query, setQuery] = useRepositoryPreference(
    run.repositoryId,
    'result-search',
    '',
    stringPreference,
  )
  const [expanded, setExpanded] = useState<number>()
  const passed = run.tests.filter((test) => test.state === 'passed').length
  const failed = run.tests.filter((test) => test.state === 'failed').length
  const skipped = run.tests.length - passed - failed
  const visible = run.tests
    .map((test, index) => ({ ...test, index }))
    .filter(
      (test) =>
        (filter !== 'failed' || test.state === 'failed') &&
        `${test.name} ${test.file}`.toLowerCase().includes(query.toLowerCase()),
    )
  return (
    <article className="checks-result" aria-label="Selected run results">
      {!compact && (
        <header className="checks-result-heading">
          <div>
            <div className="checks-run-label">
              <span className="checks-state" data-state={run.state}>
                {runState(run.state)}
              </span>
              <span>{elapsed(run)}</span>
            </div>
            <h2>{run.profile.name}</h2>
            <p>
              {run.branch ?? 'Detached HEAD'} · {run.commit?.slice(0, 7) ?? 'No commits'} ·{' '}
              {new Date(run.startedAt).toLocaleString()}
            </p>
          </div>
        </header>
      )}
      <div className="checks-result-tabs" aria-label="Run details">
        {(['results', 'output', 'coverage'] as const).map((value) => (
          <button
            type="button"
            aria-pressed={tab === value}
            key={value}
            onClick={() => setTab(value)}
          >
            {value[0].toUpperCase() + value.slice(1)}
            {value === 'results' && !!run.tests.length && <span>{run.tests.length}</span>}
          </button>
        ))}
      </div>
      {run.message && (
        <p className="checks-run-message" role={run.state === 'failed' ? 'alert' : undefined}>
          {run.message}
        </p>
      )}
      <MaestroRunProgress run={run} />
      {tab === 'output' ? (
        <div className="checks-output">
          <div className="checks-output-command">$ {run.profile.command}</div>
          <pre aria-label={run.maestro ? 'Test output' : 'Container output'} tabIndex={0}>
            {run.log ||
              (checkActive(run.state)
                ? run.maestro
                  ? 'Preparing your app…'
                  : 'Waiting for container output…'
                : 'No output was recorded.')}
          </pre>
          {checkActive(run.state) && (
            <p role="status">{runState(run.state)}. Output updates while this workspace is open.</p>
          )}
        </div>
      ) : tab === 'coverage' ? (
        <CoverageViewer run={run} runs={runs} features={features} prepareTask={prepareTask} />
      ) : (
        <>
          {run.partial && (
            <p className="checks-notice">
              Partial report: some selected checks lack complete recorded evidence. Feature coverage
              cannot be confirmed from this run.
            </p>
          )}
          {!run.tests.length ? (
            <div className="checks-empty">
              <h3>
                {checkActive(run.state)
                  ? runState(run.state)
                  : run.state === 'failed' && run.exitCode == null
                    ? 'Check could not start'
                    : run.profile.kind === 'diagnostic'
                      ? 'Diagnostic finished'
                      : 'No individual test results'}
              </h3>
              <p>
                {checkActive(run.state)
                  ? run.maestro
                    ? 'Your app is prepared automatically. Test results will appear here; build and device output is available in Output.'
                    : 'The container’s final test report will appear here. You can follow progress in Output.'
                  : run.state === 'failed' && run.exitCode == null
                    ? 'Resolve the error above, then run the check again.'
                    : run.profile.kind === 'diagnostic'
                      ? 'Review the tool’s findings and exit code in Output.'
                      : 'The command’s exit code is recorded. Configure a supported JSON reporter to explore individual tests here.'}
              </p>
              <button type="button" onClick={() => setTab('output')}>
                View output
              </button>
            </div>
          ) : (
            <>
              <div className="checks-test-summary">
                <span data-state="passed">
                  <Check size={13} aria-hidden />
                  {passed} passed
                </span>
                <span data-state="failed">
                  <X size={13} aria-hidden />
                  {failed} failed
                </span>
                <span>{skipped} skipped</span>
              </div>
              <div className="checks-result-tools">
                <div className="checks-subtabs" aria-label="Test result filter">
                  <button
                    type="button"
                    aria-pressed={filter === 'all'}
                    onClick={() => setFilter('all')}
                  >
                    All results
                  </button>
                  <button
                    type="button"
                    aria-pressed={filter === 'failed'}
                    onClick={() => setFilter('failed')}
                  >
                    Failed
                  </button>
                </div>
                <label className="input-group checks-search">
                  <Search size={13} aria-hidden />
                  <input
                    aria-label="Find a test result"
                    placeholder="Find a test…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
              </div>
              <div className="checks-test-list">
                {visible.map((test) => (
                  <div className="checks-test" key={test.index}>
                    <button
                      type="button"
                      aria-expanded={expanded === test.index}
                      onClick={() => setExpanded(expanded === test.index ? undefined : test.index)}
                    >
                      <span className="checks-test-state" data-state={test.state}>
                        {test.state === 'passed' ? (
                          <Check size={13} aria-hidden />
                        ) : test.state === 'failed' ? (
                          <X size={13} aria-hidden />
                        ) : (
                          <span aria-hidden>−</span>
                        )}
                        <span className="sr-only">{test.state}</span>
                      </span>
                      <span className="checks-test-name">
                        <strong>{test.name}</strong>
                        <small>{test.file || test.suite}</small>
                      </span>
                      {test.durationMs != null && (
                        <span className="checks-duration">{Math.round(test.durationMs)} ms</span>
                      )}
                    </button>
                    {expanded === test.index && (
                      <pre>{test.message || 'No additional details were recorded.'}</pre>
                    )}
                  </div>
                ))}
                {!visible.length && <p className="checks-help">No test results match this view.</p>}
              </div>
            </>
          )}
          {run.exitCode != null && (
            <p className="checks-exit-code">Container exit code {run.exitCode}</p>
          )}
        </>
      )}
    </article>
  )
}
