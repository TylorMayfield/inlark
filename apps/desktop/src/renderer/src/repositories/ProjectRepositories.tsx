import { repositoryWebUrl, type Repository } from '@inlark/core'
import { ContextMenuTarget, IconButton } from '@inlark/ui'
import { ExternalLink, GitBranch, Link2, LockKeyhole, Plus } from '@inlark/ui/icons'
import { useRef, useState } from 'react'
import { copyContextText } from '../ContextMenus'
import { useRepositoryServices } from './runtime'
import { repositoryButton, repositoryError } from './presentation'
import { RepositoryWorkspace } from './RepositoryWorkspace'

export function ProjectRepositories({
  repositories,
  disabled,
  add,
  unlink,
}: {
  repositories: Repository[]
  disabled: boolean
  add: () => void
  unlink: (repository: Repository) => Promise<void>
}) {
  const services = useRepositoryServices()
  const [error, setError] = useState('')
  const [workspace, setWorkspace] = useState<Repository>()
  const opener = useRef<HTMLElement | null>(null)
  const root = useRef<HTMLElement>(null)
  function openWorkspace(repository: Repository) {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setWorkspace(repository)
  }
  async function open(repository: Repository) {
    setError('')
    try {
      await services.open(repositoryWebUrl(repository))
    } catch (cause) {
      setError(repositoryError(cause, 'Could not open this repository in your browser.'))
    }
  }
  return (
    <section ref={root} aria-label="Project repositories" className="mb-6">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h4 className="text-[12px] font-medium text-secondary">
          Repositories <span className="ml-1 text-faint">{repositories.length || ''}</span>
        </h4>
        <button
          type="button"
          className={repositoryButton}
          disabled={disabled || !services.available}
          onClick={add}
        >
          <Plus size={13} aria-hidden /> Link repository
        </button>
      </div>
      {error && (
        <p role="alert" className="mb-3 text-[12px] text-danger">
          {error}
        </p>
      )}
      {!repositories.length ? (
        <div className="flex items-start gap-3 rounded-lg border border-dashed border-border-strong px-4 py-4">
          <GitBranch size={18} className="mt-0.5 shrink-0 text-faint" aria-hidden />
          <div>
            <p className="text-[12px] text-secondary">The code behind this project</p>
            <p className="mt-1 text-[11px] leading-relaxed text-muted">
              Link a GitHub repository to keep it close to the conversation.
            </p>
          </div>
        </div>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border-strong bg-surface/30">
          {repositories.map((repo) => (
            <ContextMenuTarget
              key={`${repo.provider}:${repo.id}`}
              label="Repository actions"
              items={[
                {
                  label: 'Open local workspace',
                  icon: <GitBranch size={14} />,
                  disabled: !services.available,
                  onSelect: () => openWorkspace(repo),
                },
                {
                  label: 'Open on GitHub',
                  icon: <ExternalLink size={14} />,
                  onSelect: () => open(repo),
                },
                {
                  label: 'Copy repository URL',
                  onSelect: () => copyContextText(repositoryWebUrl(repo)),
                },
                {
                  label: 'Unlink repository',
                  icon: <Link2 size={14} />,
                  disabled,
                  onSelect: () => unlink(repo),
                },
              ]}
            >
              <li className="flex min-w-0 items-center gap-3 px-4 py-3.5">
                <GitBranch size={17} className="shrink-0 text-muted" aria-hidden />
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    className="max-w-full truncate rounded text-left text-[12px] font-medium text-strong hover:underline focus-visible:outline-2"
                    onClick={() => openWorkspace(repo)}
                  >
                    {repo.owner}/{repo.name}
                  </button>
                  {repo.description && (
                    <p className="mt-1 truncate text-[11px] text-muted">{repo.description}</p>
                  )}
                  <p className="mt-1.5 flex items-center gap-2 text-[10px] text-faint">
                    GitHub{' '}
                    {repo.private ? (
                      <>
                        <span aria-hidden>·</span>
                        <LockKeyhole size={10} aria-hidden /> Private
                      </>
                    ) : (
                      <>
                        <span aria-hidden>·</span> Public
                      </>
                    )}
                    {repo.archived && (
                      <>
                        <span aria-hidden>·</span> Archived
                      </>
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  data-repository-workspace-trigger
                  className={repositoryButton + ' shrink-0'}
                  disabled={!services.available}
                  onClick={() => openWorkspace(repo)}
                >
                  Work locally
                </button>
                <IconButton
                  label={`Open ${repo.owner}/${repo.name} on GitHub`}
                  tooltipDelay={500}
                  className="shrink-0"
                  onClick={() => void open(repo)}
                >
                  <ExternalLink size={14} aria-hidden />
                </IconButton>
                <IconButton
                  disabled={disabled}
                  label={`Unlink ${repo.owner}/${repo.name}`}
                  tooltipDelay={500}
                  className="shrink-0"
                  onClick={() => void unlink(repo)}
                >
                  <Link2 size={14} aria-hidden />
                </IconButton>
              </li>
            </ContextMenuTarget>
          ))}
        </ul>
      )}
      {workspace && (
        <RepositoryWorkspace
          key={workspace.id}
          repository={workspace}
          close={() => {
            setWorkspace(undefined)
            requestAnimationFrame(() => {
              if (opener.current?.isConnected) opener.current.focus({ preventScroll: true })
              else
                root.current
                  ?.querySelector<HTMLButtonElement>('[data-repository-workspace-trigger]')
                  ?.focus({ preventScroll: true })
            })
          }}
        />
      )}
    </section>
  )
}
