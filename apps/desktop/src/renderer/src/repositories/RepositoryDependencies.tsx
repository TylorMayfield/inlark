import type { RepositoryDependencyReport, RepositoryTaskDraft } from '@inlark/core'
import { Box, RefreshCw, Search } from '@inlark/ui/icons'
import { useEffect, useRef, useState } from 'react'
import { useRepositoryServices } from './runtime'
import { repositoryButton, repositoryError } from './presentation'
import { dependencyChange, dependencyKey, dependencyUpdateTask } from './dependency-model'
import { useRepositoryPreference, stringPreference } from './useRepositoryPreference'

const savedReports = new Map<string, RepositoryDependencyReport>()
function rememberReport(id: string, report: RepositoryDependencyReport) {
  savedReports.delete(id)
  savedReports.set(id, report)
  while (savedReports.size > 3) savedReports.delete(savedReports.keys().next().value!)
}

export function RepositoryDependencies({
  repositoryId,
  prepareTask,
}: {
  repositoryId: string
  prepareTask: (draft: RepositoryTaskDraft) => void
}) {
  const services = useRepositoryServices()
  const [report, setReport] = useState<RepositoryDependencyReport | undefined>(() =>
    savedReports.get(repositoryId),
  )
  const [selectedKeys, setSelectedKeys] = useRepositoryPreference<string[]>(
    repositoryId,
    'dependency-selection',
    [],
    (v): v is string[] =>
      Array.isArray(v) &&
      v.length <= 4000 &&
      v.every((key) => typeof key === 'string' && key.length <= 1200),
  )
  const selected = new Set(selectedKeys)
  function setSelected(update: Set<string> | ((previous: Set<string>) => Set<string>)) {
    setSelectedKeys((previous) => [
      ...(typeof update === 'function' ? update(new Set(previous)) : update),
    ])
  }
  const [busy, setBusy] = useState(false)
  const [restoring, setRestoring] = useState(!savedReports.has(repositoryId))
  const pending = useRef(false)
  const active = useRef(true)
  const sequence = useRef(0)
  const [error, setError] = useState('')
  const [query, setQuery] = useRepositoryPreference(
    repositoryId,
    'dependency-search',
    '',
    stringPreference,
  )
  const [filter, setFilter] = useRepositoryPreference<'all' | 'updates'>(
    repositoryId,
    'dependency-filter',
    'all',
    (v): v is 'all' | 'updates' => v === 'all' || v === 'updates',
  )
  useEffect(() => {
    active.current = true
    const request = ++sequence.current
    void services
      .dependenciesSaved(repositoryId)
      .then(
        (saved) => {
          if (!active.current || sequence.current !== request) return
          setReport(saved ?? undefined)
          if (saved) rememberReport(repositoryId, saved)
          else savedReports.delete(repositoryId)
        },
        (cause) => {
          if (active.current && sequence.current === request)
            setError(
              repositoryError(
                cause,
                'Could not restore the saved dependency check. Check again to refresh it.',
              ),
            )
        },
      )
      .finally(() => {
        if (active.current && sequence.current === request) setRestoring(false)
      })
    return () => {
      active.current = false
      sequence.current++
    }
  }, [repositoryId, services])
  async function check() {
    if (pending.current) return
    pending.current = true
    const request = ++sequence.current
    setBusy(true)
    setError('')
    try {
      const next = await services.dependencies(repositoryId)
      if (!active.current || sequence.current !== request) return
      setReport(next)
      rememberReport(repositoryId, next)
      const eligible = new Set(
        next.dependencies
          .filter((row) => ['major', 'minor', 'patch', 'review'].includes(dependencyChange(row)))
          .map(dependencyKey),
      )
      setSelected((previous) => new Set([...previous].filter((key) => eligible.has(key))))
    } catch (cause) {
      if (active.current) setError(repositoryError(cause, 'Could not check releases. Try again.'))
    } finally {
      pending.current = false
      if (active.current) {
        setBusy(false)
        setRestoring(false)
      }
    }
  }
  const rows = report?.dependencies ?? []
  const updateAvailable = (row: (typeof rows)[number]) =>
    ['major', 'minor', 'patch', 'review'].includes(dependencyChange(row))
  const updates = rows.filter(updateAvailable)
  const visible = rows.filter(
    (row) =>
      (filter === 'all' || updateAvailable(row)) &&
      `${row.name} ${row.manifest}`.toLowerCase().includes(query.toLowerCase()),
  )
  const chosen = rows.filter((row) => selected.has(dependencyKey(row)) && updateAvailable(row))
  const selectable = visible.filter(updateAvailable)
  return (
    <section
      className="repo-section"
      aria-label="Repository dependencies"
      aria-busy={busy || restoring}
    >
      <header className="repo-section-heading">
        <div>
          <h2>Dependencies</h2>
          <p>Compare JavaScript package declarations with public npm releases.</p>
        </div>
        <button
          type="button"
          className={repositoryButton}
          disabled={busy || restoring}
          onClick={() => void check()}
        >
          <RefreshCw size={14} aria-hidden />
          {busy ? 'Checking releases…' : report ? 'Check again' : 'Check dependencies'}
        </button>
      </header>
      {error && (
        <p role="alert" className="repo-inline-error">
          {error}
        </p>
      )}
      {!report && restoring ? (
        <p className="repo-table-empty" role="status">
          Restoring your last dependency check…
        </p>
      ) : !report ? (
        <div className="repo-section-empty">
          <Box size={28} aria-hidden />
          <h3>{busy ? 'Checking package releases' : 'Keep your project up to date'}</h3>
          <p>
            {busy
              ? 'Reading tracked package.json files and checking npm for published versions.'
              : 'Check packages across your repository, then prepare a Codex task for the updates you choose.'}
          </p>
          {!busy && (
            <button type="button" className={repositoryButton} onClick={() => void check()}>
              Check dependencies
            </button>
          )}
        </div>
      ) : !rows.length ? (
        <div className="repo-section-empty">
          <Box size={28} aria-hidden />
          <h3>No JavaScript dependencies found</h3>
          <p>
            {report.manifests
              ? 'The tracked package manifests have no dependency declarations.'
              : 'Checks currently support tracked package.json files, including monorepo packages.'}
          </p>
        </div>
      ) : (
        <>
          <div className="repo-dependency-tools">
            <div className="repo-filter-group" aria-label="Dependency filter">
              {(['all', 'updates'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={filter === value}
                  onClick={() => setFilter(value)}
                >
                  {value === 'all'
                    ? `All packages ${rows.length}`
                    : `Review updates ${updates.length}`}
                </button>
              ))}
            </div>
            <label className="input-group repo-package-search">
              <Search size={14} aria-hidden />
              <input
                aria-label="Find a dependency"
                placeholder="Find a package…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          </div>
          <div className="repo-dependency-table-wrap">
            <table className="repo-dependency-table">
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label="Select visible dependency updates"
                      disabled={busy || !selectable.length}
                      checked={
                        !!selectable.length &&
                        selectable.every((row) => selected.has(dependencyKey(row)))
                      }
                      onChange={(event) => {
                        const checked = event.target.checked
                        setSelected((previous) => {
                          const next = new Set(previous)
                          for (const row of selectable) {
                            if (checked) next.add(dependencyKey(row))
                            else next.delete(dependencyKey(row))
                          }
                          return next
                        })
                      }}
                    />
                  </th>
                  <th scope="col">Package</th>
                  <th scope="col">Declared</th>
                  <th scope="col">Latest</th>
                  <th scope="col">Release</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => {
                  const kind = dependencyChange(row)
                  const key = dependencyKey(row)
                  return (
                    <tr key={key}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Select ${row.name} in ${row.manifest} ${row.section}`}
                          disabled={busy || !updateAvailable(row)}
                          checked={selected.has(key)}
                          onChange={(event) => {
                            const checked = event.target.checked
                            setSelected((previous) => {
                              const next = new Set(previous)
                              if (checked) next.add(key)
                              else next.delete(key)
                              return next
                            })
                          }}
                        />
                      </td>
                      <th scope="row">
                        <span>{row.name}</span>
                        <small title={`${row.manifest} · ${row.section}`}>
                          {row.manifest} · {row.section}
                        </small>
                      </th>
                      <td className="repo-version">{row.declared}</td>
                      <td className="repo-version">{row.latest ?? 'Unavailable'}</td>
                      <td>
                        <span
                          className="repo-release"
                          data-kind={kind}
                          title={row.problem ?? undefined}
                        >
                          {kind === 'current'
                            ? 'No newer release'
                            : kind === 'unavailable'
                              ? 'Not checked'
                              : kind === 'review'
                                ? 'Review version'
                                : `${kind[0]!.toUpperCase()}${kind.slice(1)} update`}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {!visible.length && <p className="repo-table-empty">No packages match this view.</p>}
          </div>
          <div className="repo-dependency-summary">
            <p>
              {report.manifests} {report.manifests === 1 ? 'manifest' : 'manifests'}. Last checked{' '}
              {new Date(report.checkedAt).toLocaleString()}. Local and workspace references are
              skipped.
            </p>
            <button
              type="button"
              className={
                repositoryButton + ' bg-primary-solid text-white hover:bg-primary-solid/90'
              }
              disabled={busy || !chosen.length}
              onClick={() => prepareTask(dependencyUpdateTask(chosen))}
            >
              Prepare update task{chosen.length ? ` (${chosen.length})` : ''}
            </button>
          </div>
        </>
      )}
    </section>
  )
}
