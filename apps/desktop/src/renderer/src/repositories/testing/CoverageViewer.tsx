import type { CheckRun, FeatureTestMapping, RepositoryTaskDraft } from '@inlark/core'
import { useRepositoryPreference } from '../useRepositoryPreference'
import { featureCoverage, featureMappingTask } from './model'
import { repositoryButton } from '../presentation'

export function CoverageViewer({
  run,
  runs,
  features,
  prepareTask,
}: {
  run: CheckRun
  runs: CheckRun[]
  features: FeatureTestMapping[]
  prepareTask: (draft: RepositoryTaskDraft) => void
}) {
  const [level, setLevel] = useRepositoryPreference<'unit' | 'e2e' | 'features'>(
    run.repositoryId,
    'coverage-level',
    run.profile.kind === 'e2e' ? 'e2e' : 'unit',
    (v): v is 'unit' | 'e2e' | 'features' =>
      typeof v === 'string' && ['unit', 'e2e', 'features'].includes(v),
  )
  const sources = featureCoverage(features, runs, run.branch)
  const source = level === run.profile.kind ? run : level === 'unit' ? sources.unit : sources.e2e
  return (
    <section className="checks-coverage" aria-label="Test coverage">
      <div className="checks-coverage-heading">
        <div className="checks-subtabs" aria-label="Coverage level">
          {(['unit', 'e2e', 'features'] as const).map((value) => (
            <button
              type="button"
              key={value}
              aria-pressed={level === value}
              onClick={() => setLevel(value)}
            >
              {value === 'unit' ? 'Unit' : value === 'e2e' ? 'E2E' : 'Features'}
            </button>
          ))}
        </div>
        {level === 'features' && (
          <button
            type="button"
            className={repositoryButton}
            onClick={() => prepareTask(featureMappingTask())}
          >
            Edit mapping with Codex
          </button>
        )}
      </div>
      {level === 'features' ? (
        <>
          <p className="checks-help">
            Feature coverage comes from explicit test mappings. Unit and E2E results below use the
            latest completed runs on {run.branch ?? 'this checkout'}.
          </p>
          {!features.length ? (
            <div className="checks-empty">
              <h3>Connect features to their tests</h3>
              <p>
                Ask Codex to map real features to unit tests, E2E tests, and screen captures in
                .inlark/features.json.
              </p>
              <button
                type="button"
                className={repositoryButton}
                onClick={() => prepareTask(featureMappingTask())}
              >
                Map features with Codex
              </button>
            </div>
          ) : (
            <div className="checks-table-scroll">
              <table className="checks-table">
                <thead>
                  <tr>
                    <th>Feature</th>
                    <th>Unit tests</th>
                    <th>E2E tests</th>
                    <th>Linked screens</th>
                  </tr>
                </thead>
                <tbody>
                  {sources.rows.map((row) => (
                    <tr key={row.id}>
                      <th scope="row">{row.name}</th>
                      {[row.unit, row.e2e].map((tests, index) => (
                        <td
                          key={index}
                          data-state={
                            tests.failed
                              ? 'failed'
                              : !tests.partial && tests.total && tests.passed === tests.total
                                ? 'passed'
                                : ''
                          }
                        >
                          {!tests.configured
                            ? 'Not mapped'
                            : tests.partial
                              ? 'Incomplete report'
                              : !tests.total
                                ? 'No matching results'
                                : `${tests.passed}/${tests.total} passed`}
                        </td>
                      ))}
                      <td>{row.screens.length || 'None mapped'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="checks-coverage-sources">
            {[sources.unit, sources.e2e]
              .filter((r): r is CheckRun => !!r)
              .map((r) => (
                <span key={r.id}>
                  {r.profile.kind === 'unit' ? 'Unit' : 'E2E'}:{' '}
                  {r.commit?.slice(0, 7) ?? 'Uncommitted'} ·{' '}
                  {new Date(r.startedAt).toLocaleString()}
                </span>
              ))}
          </div>
        </>
      ) : source?.coverage ? (
        <>
          <p className="checks-help">
            {source.profile.name} · {source.commit?.slice(0, 7) ?? 'Uncommitted'} ·{' '}
            {new Date(source.startedAt).toLocaleString()}. Current working changes were included in
            the test snapshot.
          </p>
          <div className="checks-table-scroll">
            <table className="checks-table checks-coverage-table">
              <thead>
                <tr>
                  <th>File</th>
                  <th>Lines</th>
                  <th>Statements</th>
                  <th>Functions</th>
                  <th>Branches</th>
                </tr>
              </thead>
              <tbody>
                {[source.coverage.total, ...source.coverage.files].map((file, index) => (
                  <tr
                    key={`${index}-${file.file}`}
                    className={index === 0 ? 'checks-total' : undefined}
                  >
                    <th scope="row" title={file.file}>
                      {file.file}
                    </th>
                    {(['lines', 'statements', 'functions', 'branches'] as const).map((metric) => (
                      <td
                        key={metric}
                        title={`${file[metric].covered} of ${file[metric].total} covered`}
                      >
                        {file[metric].total ? `${file[metric].pct.toFixed(1)}%` : 'No statements'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="checks-empty">
          <h3>No {level === 'unit' ? 'unit' : 'E2E'} coverage report yet</h3>
          <p>
            Enable Istanbul JSON-summary coverage in this test suite and set its coverage path in
            Test settings. E2E coverage needs application instrumentation.
          </p>
          <p>Missing coverage stays unknown; a successful test run does not imply code coverage.</p>
        </div>
      )}
    </section>
  )
}
