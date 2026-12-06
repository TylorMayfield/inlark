import type { CloneProgress } from './contracts'

const stages = {
  receiving: 'Downloading objects',
  resolving: 'Resolving changes',
  checkout: 'Writing files to disk',
  finalizing: 'Finishing setup',
}

export function RepositoryCloneProgress({
  name,
  progress,
}: {
  name: string
  progress: CloneProgress | null
}) {
  const label = progress ? stages[progress.stage] : 'Connecting to GitHub'
  const percent =
    progress && progress.total > 0
      ? Math.min(100, Math.max(0, Math.floor((progress.completed / progress.total) * 100)))
      : undefined
  const bytes = progress?.receivedBytes ?? 0
  const size =
    bytes >= 1024 * 1024
      ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
      : `${Math.ceil(bytes / 1024)} KB`

  return (
    <div className="repo-clone-progress">
      <p className="text-[12px] font-medium text-strong">Cloning {name}</p>
      <div className="mt-2 flex items-center justify-between gap-3 text-[11px] text-muted">
        <span role="status">{label}…</span>
        <span className="shrink-0 tabular-nums" aria-hidden>
          {percent === undefined ? 'In progress' : `${percent}%`}
        </span>
      </div>
      <div
        className="repo-clone-track"
        role="progressbar"
        aria-label={`Cloning ${name}: ${label}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={percent === undefined ? label : `${label}: ${percent}%`}
      >
        <span
          className={`repo-clone-fill${percent === undefined ? ' is-indeterminate' : ''}`}
          style={percent === undefined ? undefined : { width: `${percent}%` }}
        />
      </div>
      <p className="mt-2 text-[10px] text-faint tabular-nums">
        {progress && progress.total > 0
          ? `${progress.completed.toLocaleString()} of ${progress.total.toLocaleString()} ${progress.stage === 'checkout' ? 'files' : progress.stage === 'resolving' ? 'changes' : 'objects'}${bytes > 0 ? ` · ${size} received` : ''}`
          : 'Your repository will open here when it’s ready.'}
      </p>
    </div>
  )
}
