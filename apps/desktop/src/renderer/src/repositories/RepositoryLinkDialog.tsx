import { parseRepositoryReference, type Repository, type RepositoryReference } from '@inlark/core'
import { Modal } from '@inlark/ui'
import { Github, GitBranch, Link2, LockKeyhole, Search } from '@inlark/ui/icons'
import { useEffect, useState } from 'react'
import { useRepositoryServices } from './runtime'
import { repositoryButton, repositoryError } from './presentation'

export function RepositoryLinkDialog({
  projectName,
  linked,
  link,
  close,
  openSettings,
}: {
  projectName: string
  linked: Repository[]
  link: (reference: RepositoryReference) => Promise<void>
  close: () => void
  openSettings?: () => void
}) {
  const services = useRepositoryServices()
  const [reference, setReference] = useState('')
  const [filter, setFilter] = useState('')
  const [repositories, setRepositories] = useState<Repository[]>([])
  const [connected, setConnected] = useState(false)
  const [nextPage, setNextPage] = useState<number | null>(null)
  const [loading, setLoading] = useState(services.available)
  const [saving, setSaving] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [linkError, setLinkError] = useState('')
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    if (!services.available) return
    let active = true
    setLoading(true)
    setLoadError('')
    void (async () => {
      try {
        const connection = await services.connection()
        if (!active) return
        setConnected(Boolean(connection))
        if (!connection) return
        const page = await services.list()
        if (active) {
          setRepositories(page.repositories)
          setNextPage(page.nextPage)
        }
      } catch (cause) {
        if (active) setLoadError(repositoryError(cause, 'Could not load repositories. Try again.'))
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [services, revision])

  async function loadMore() {
    if (loading || nextPage === null) return
    setLoading(true)
    setLoadError('')
    try {
      const page = await services.list(nextPage)
      setRepositories((previous) => [
        ...new Map(
          [...previous, ...page.repositories].map((repository) => [repository.id, repository]),
        ).values(),
      ])
      setNextPage(page.nextPage)
    } catch (cause) {
      setLoadError(repositoryError(cause, 'Could not load more repositories. Try again.'))
    } finally {
      setLoading(false)
    }
  }

  async function choose(repository: RepositoryReference) {
    if (saving) return
    setSaving(true)
    setLinkError('')
    try {
      await link({ provider: repository.provider, owner: repository.owner, name: repository.name })
      close()
    } catch (cause) {
      setLinkError(repositoryError(cause, 'Could not link this repository. Try again.'))
    } finally {
      setSaving(false)
    }
  }

  const matching = repositories.filter((repo) =>
    `${repo.owner}/${repo.name}`.toLowerCase().includes(filter.trim().toLowerCase()),
  )
  const unavailable = !services.available || saving
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open && !saving) close()
      }}
      title="Link repository"
      description={`Keep a repository alongside conversations in ${projectName}.`}
      className="w-140"
    >
      <form
        className="grid gap-3"
        aria-busy={saving}
        onSubmit={(event) => {
          event.preventDefault()
          const parsed = parseRepositoryReference(reference)
          if (!parsed) {
            setLinkError('Enter owner/name or a GitHub repository URL.')
            return
          }
          void choose(parsed)
        }}
      >
        <label className="grid gap-2 text-[12px] font-medium text-secondary">
          Repository URL or owner/name
          <input
            autoFocus
            value={reference}
            onChange={(event) => setReference(event.target.value)}
            placeholder="https://github.com/owner/repository"
            maxLength={500}
            disabled={unavailable}
            className="w-full rounded-md border border-border-strong bg-raised px-3 py-2.5 text-[12px] focus-visible:outline-2"
          />
        </label>
        <div className="flex justify-end">
          <button
            type="submit"
            className={repositoryButton}
            disabled={unavailable || !reference.trim()}
          >
            <Link2 size={13} aria-hidden /> {saving ? 'Linking…' : 'Link repository'}
          </button>
        </div>
        {linkError && (
          <p role="alert" className="text-[12px] leading-relaxed text-danger">
            {linkError}
          </p>
        )}
      </form>
      <div className="mt-5 border-t border-border pt-5">
        <h3 className="flex items-center gap-2 text-[12px] font-medium text-secondary">
          <Github size={15} aria-hidden /> Your repositories
        </h3>
        {connected && (
          <label className="relative mt-3 block">
            <Search
              size={14}
              className="pointer-events-none absolute left-3 top-3 text-muted"
              aria-hidden
            />
            <input
              aria-label="Filter loaded repositories"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="Filter loaded repositories…"
              className="w-full rounded-md border border-border-strong bg-raised py-2.5 pl-9 pr-3 text-[12px] focus-visible:outline-2"
            />
          </label>
        )}
        {loadError && (
          <p role="alert" className="mt-3 text-[12px] leading-relaxed text-danger">
            {loadError}{' '}
            <button
              type="button"
              className="rounded underline focus-visible:outline-2"
              disabled={loading || saving}
              onClick={() => setRevision((n) => n + 1)}
            >
              Retry
            </button>
          </p>
        )}
        <ul className="mt-3 max-h-65 divide-y divide-border overflow-auto" aria-busy={loading}>
          {matching.map((repo) => {
            const alreadyLinked = linked.some(
              (item) => item.provider === repo.provider && item.id === repo.id,
            )
            return (
              <li key={repo.id}>
                <button
                  type="button"
                  disabled={unavailable || alreadyLinked}
                  className="flex w-full items-center gap-3 rounded-md px-2 py-3 text-left hover:bg-hover focus-visible:outline-2 disabled:opacity-50"
                  onClick={() => void choose(repo)}
                >
                  <GitBranch size={16} className="shrink-0 text-muted" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12px] font-medium text-strong">
                      {repo.owner}/{repo.name}
                    </span>
                    {repo.description && (
                      <span className="mt-1 block truncate text-[11px] text-muted">
                        {repo.description}
                      </span>
                    )}
                  </span>
                  {repo.private && (
                    <LockKeyhole
                      size={12}
                      className="shrink-0 text-muted"
                      aria-label="Private repository"
                    />
                  )}
                  <span className="text-[11px] text-muted">
                    {alreadyLinked ? 'Linked' : 'Link'}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
        {loading && (
          <p role="status" className="py-3 text-[12px] text-muted">
            Loading repositories…
          </p>
        )}
        {!loading && connected && !matching.length && !loadError && (
          <p className="py-3 text-[12px] leading-relaxed text-muted">
            {filter
              ? 'No matching repositories on the loaded pages.'
              : 'No repositories are available for this token. Check its repository selection and organization approval.'}
          </p>
        )}
        {nextPage !== null && (
          <button
            type="button"
            className={repositoryButton + ' mt-3 w-full'}
            disabled={loading || saving}
            onClick={() => void loadMore()}
          >
            Load more repositories
          </button>
        )}
        {!loading && !connected && (
          <div className="grid gap-3 py-2">
            <p className="text-[12px] leading-relaxed text-muted">
              {services.available
                ? 'Paste a public repository above, or connect GitHub to browse your repositories and link private ones.'
                : 'Open the desktop app to link repositories.'}
            </p>
            {services.available && openSettings && (
              <button
                type="button"
                className={repositoryButton + ' justify-self-start'}
                disabled={saving}
                onClick={() => {
                  close()
                  openSettings()
                }}
              >
                Connect GitHub
              </button>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
