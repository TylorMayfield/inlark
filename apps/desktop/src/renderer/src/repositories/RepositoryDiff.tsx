import type { RepositoryDiff as Diff } from '@inlark/core'
import { useEffect, useState } from 'react'
import { GitBranch } from '@inlark/ui/icons'
import type { DiffSelection } from './worktree-model'
import { diffLineKind } from './worktree-model'
import { useRepositoryServices } from './runtime'
import { repositoryError } from './presentation'
import { RepositoryImagePreview } from './RepositoryImagePreview'

export function RepositoryDiff({
  repositoryId,
  selected,
  revision,
}: {
  repositoryId: string
  selected: DiffSelection | null
  revision: string
}) {
  const local = useRepositoryServices().local
  const [diff, setDiff] = useState<Diff>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [retry, setRetry] = useState(0)
  const [view, setView] = useState<'preview' | 'diff'>('preview')
  useEffect(() => setView('preview'), [repositoryId, selected?.path, selected?.staged])
  useEffect(() => {
    if (!selected) {
      setDiff(undefined)
      return
    }
    let active = true
    setError('')
    setLoading(true)
    setDiff((previous) =>
      previous?.path === selected.path && previous.staged === selected.staged
        ? previous
        : undefined,
    )
    void local
      .diff(repositoryId, selected.path, selected.staged)
      .then(
        (result) => {
          if (active) setDiff(result)
        },
        (cause) => {
          if (active)
            setError(repositoryError(cause, 'Could not load this diff. Refresh and try again.'))
        },
      )
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [repositoryId, selected?.path, selected?.staged, revision, retry, local])
  if (!selected)
    return (
      <div className="repo-diff-empty">
        <GitBranch size={27} aria-hidden />
        <p className="mt-3 text-[13px] text-secondary">Your working tree is clean</p>
        <p className="mt-1 text-[12px] text-muted">
          Changes made on disk appear here automatically.
        </p>
      </div>
    )
  return (
    <section className="repo-diff" aria-label="File diff" aria-busy={loading}>
      <header className="flex items-center gap-3 border-b border-border px-4 py-3">
        <span
          className="min-w-0 flex-1 truncate font-mono text-[11px] text-strong"
          title={selected.path}
        >
          {selected.path}
        </span>
        <span className="text-[10px] text-muted">
          {selected.staged ? 'Staged' : 'Working tree'}
        </span>
        {diff?.images && (
          <div className="repo-diff-view" role="group" aria-label="File view">
            <button
              type="button"
              aria-pressed={view === 'preview'}
              onClick={() => setView('preview')}
            >
              Preview
            </button>
            <button type="button" aria-pressed={view === 'diff'} onClick={() => setView('diff')}>
              Diff
            </button>
          </div>
        )}
      </header>
      {error ? (
        <p role="alert" className="p-4 text-[12px] text-danger">
          {error}{' '}
          <button type="button" className="underline" onClick={() => setRetry((n) => n + 1)}>
            Retry
          </button>
        </p>
      ) : diff?.images && view === 'preview' ? (
        <RepositoryImagePreview
          key={`${repositoryId}:${selected.path}:${selected.staged}`}
          images={diff.images}
          path={selected.path}
          staged={selected.staged}
        />
      ) : diff ? (
        <>
          {diff.binary && (
            <p className="border-b border-border px-4 py-3 text-[12px] text-muted">
              Binary or large file. A text preview is unavailable.
            </p>
          )}
          {diff.patch ? (
            <pre
              className="repo-patch"
              tabIndex={0}
              aria-label={`${selected.staged ? 'Staged' : 'Working tree'} changes in ${selected.path}`}
            >
              <code>
                {diff.patch.split('\n').map((line, index) => (
                  <span key={index} className={`repo-diff-line ${diffLineKind(line)}`}>
                    {line || ' '}
                    {'\n'}
                  </span>
                ))}
              </code>
            </pre>
          ) : (
            !diff.binary && (
              <p className="p-4 text-[12px] text-muted">
                No text changes in this version of the file.
              </p>
            )
          )}
          {diff.truncated && (
            <p className="border-t border-border px-4 py-2 text-[11px] text-muted">
              Preview limited to 200 KB. The full file remains on disk.
            </p>
          )}
        </>
      ) : (
        <p role="status" className="p-4 text-[12px] text-muted">
          Loading diff…
        </p>
      )}
    </section>
  )
}
