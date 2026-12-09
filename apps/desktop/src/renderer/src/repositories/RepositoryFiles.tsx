import type { GitFileChange } from '@inlark/core'
import { ContextMenuTarget, IconButton } from '@inlark/ui'
import { Check, Plus, Minus } from '@inlark/ui/icons'
import type { DiffSelection } from './worktree-model'

export function RepositoryFiles({
  changes,
  selected,
  select,
  disabled,
  stage,
}: {
  changes: GitFileChange[]
  selected: DiffSelection | null
  select: (selection: DiffSelection) => void
  disabled: boolean
  stage: (paths: string[], staged: boolean) => void
}) {
  return (
    <aside className="repo-files" aria-label="Repository files">
      {[true, false].map((staged) => {
        const files = changes.filter((file) => (staged ? file.index : file.worktree))
        return (
          <section key={String(staged)} className="mb-4">
            <header className="flex items-center gap-2 px-6 py-3">
              <h3 className="flex-1 text-[11px] font-medium text-secondary">
                {staged ? 'Ready to commit' : 'Changes'}{' '}
                <span className="ml-1 text-faint">{files.length}</span>
              </h3>
              {files.length > 0 && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    stage(
                      files.map((file) => file.path),
                      !staged,
                    )
                  }
                  className="rounded px-1 text-[10px] text-muted hover:text-strong focus-visible:outline-2 disabled:opacity-40"
                >
                  {staged ? 'Remove all' : 'Add all'}
                </button>
              )}
            </header>
            {!files.length && (
              <p className="px-6 pb-2 text-[11px] text-faint">
                {staged ? 'Add files to include them in your commit.' : 'Nothing else has changed.'}
              </p>
            )}
            {files.map((file) => {
              const active = selected?.path === file.path && selected.staged === staged
              const kind = staged ? file.index! : file.worktree!
              return (
                <ContextMenuTarget
                  key={file.path}
                  label="Changed file actions"
                  items={[
                    { label: 'View diff', onSelect: () => select({ path: file.path, staged }) },
                    {
                      label: staged ? 'Unstage file' : 'Stage file',
                      disabled,
                      onSelect: () => stage([file.path], !staged),
                    },
                  ]}
                >
                  <div
                    className={`mx-4 flex items-center gap-1 rounded-md ${active ? 'bg-selected' : 'hover:bg-hover'}`}
                  >
                    <button
                      type="button"
                      aria-label={`${staged ? 'Staged' : 'Working tree'} diff for ${file.path}`}
                      aria-current={active ? 'true' : undefined}
                      className="flex min-w-0 flex-1 items-center gap-2 rounded px-2 py-2 text-left focus-visible:outline-2"
                      onClick={() => select({ path: file.path, staged })}
                    >
                      <span aria-label={kind} className={`repo-file-badge ${kind}`}>
                        {kind === 'conflicted'
                          ? '!'
                          : kind === 'untracked'
                            ? 'U'
                            : kind === 'typeChanged'
                              ? 'T'
                              : kind[0]!.toUpperCase()}
                      </span>
                      <span
                        className="truncate text-[11px] text-secondary"
                        title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
                      >
                        {file.path}
                      </span>
                      {staged && (
                        <Check size={11} className="ml-auto shrink-0 text-faint" aria-hidden />
                      )}
                    </button>
                    <IconButton
                      label={`${staged ? 'Unstage' : 'Stage'} ${file.path}`}
                      disabled={disabled}
                      className="mr-1 shrink-0"
                      onClick={() => stage([file.path], !staged)}
                    >
                      {staged ? <Minus size={12} aria-hidden /> : <Plus size={12} aria-hidden />}
                    </IconButton>
                  </div>
                </ContextMenuTarget>
              )
            })}
          </section>
        )
      })}
    </aside>
  )
}
