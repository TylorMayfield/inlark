import {
  AlertCircle,
  ChevronRight,
  Folder,
  GitBranch,
  Search,
  ShieldCheck,
  Terminal,
  X,
} from '@inlark/ui/icons'
import { useRef, type Ref } from 'react'
import type { Repository } from '@inlark/core'
import { IconButton } from '@inlark/ui'
import { LoadingState } from './LoadingStates'
import { stringPreference, useRepositoryPreference } from './repositories/useRepositoryPreference'
import type { Project } from './Projects'
import { SidebarItem } from './native-mail/navigation/WorkspaceSidebar'
import { RepositoryWorkspace } from './repositories/RepositoryWorkspace'
import { useRepositoryServices } from './repositories/runtime'
import { preloadRepository } from './repositories/useCodePreload'
import { AppStoreIcon } from './appstore/AppStoreIcon'
import { RevenueIcon } from './revenuecat/RevenueIcon'
import type { CodeHomeView } from './CodeLanding'
import { useAttention } from './code-attention/useAttention'

export type CodeLocation = {
  projectId: string
  repositoryId: string
  section?: 'changes' | 'tasks' | 'dependencies' | 'qa'
  taskId?: string
  sequence?: number
}
export const isCodeLocation = (value: unknown): value is CodeLocation | null =>
  value === null ||
  (typeof value === 'object' &&
    'projectId' in value &&
    typeof value.projectId === 'string' &&
    'repositoryId' in value &&
    typeof value.repositoryId === 'string')

export function codeRepositories(projects: Project[]) {
  return projects.flatMap((project) =>
    (project.repositories ?? []).map((repository) => ({ project, repository })),
  )
}

export function CodeSidebar({
  projects,
  active,
  select,
  manage,
  loading,
  error,
  retry,
  disabled,
  managing = false,
  landingView = 'overview',
  changeView,
}: {
  projects: Project[]
  active: CodeLocation | null
  select: (location: CodeLocation | null) => void
  manage: () => void
  loading: boolean
  error: boolean
  retry: () => void
  disabled: boolean
  managing?: boolean
  landingView?: CodeHomeView
  changeView: (view: CodeHomeView) => void
}) {
  const services = useRepositoryServices()
  const repositories = codeRepositories(projects)
  const waiting = useAttention(projects).items.filter((item) => item.group === 'attention')
  return (
    <nav aria-label="Code projects" className="grid content-start gap-0.5">
      {(
        [
          { id: 'attention', label: 'Needs attention', icon: AlertCircle },
          { id: 'overview', label: 'All repositories', icon: Terminal },
          { id: 'qa', label: 'QA', icon: ShieldCheck },
          { id: 'revenue', label: 'Revenue', icon: RevenueIcon },
          { id: 'app-store', label: 'App Store', icon: AppStoreIcon },
        ] as const
      ).map(({ id, label, icon: Icon }) => (
        <SidebarItem
          key={id}
          aria-current={!active && !managing && landingView === id ? 'page' : undefined}
          disabled={disabled}
          onClick={() => changeView(id)}
        >
          <Icon size={16} aria-hidden /> {label}
          {(id === 'overview' || (id === 'attention' && waiting.length > 0)) && (
            <span className="ml-auto text-[10px] tabular-nums text-muted">
              {id === 'overview' ? repositories.length : waiting.length}
            </span>
          )}
        </SidebarItem>
      ))}
      <h2 className="mt-6 px-2 pb-2 text-[10px] font-medium text-muted">Repositories</h2>
      {loading ? (
        <LoadingState label="Loading repositories" className="px-2 py-3">
          <div className="grid gap-5">
            {[70, 54, 65].map((width) => (
              <i key={width} className="loading-line" style={{ width: `${width}%` }} />
            ))}
          </div>
        </LoadingState>
      ) : error ? (
        <div className="px-2 py-3 text-xs text-muted" role="alert">
          Could not load repositories.
          <button
            type="button"
            className="mt-2 block underline"
            onClick={retry}
            disabled={disabled}
          >
            Retry
          </button>
        </div>
      ) : !repositories.length ? (
        <p className="px-2 py-3 text-xs text-muted">No linked repositories yet.</p>
      ) : (
        repositories.map(({ project, repository }) => (
          <SidebarItem
            key={`${project.id}:${repository.id}`}
            title={`${repository.owner}/${repository.name} · ${project.name}`}
            aria-current={
              !managing && active?.projectId === project.id && active.repositoryId === repository.id
                ? 'page'
                : undefined
            }
            disabled={disabled}
            onPointerEnter={() => {
              if (!disabled) void preloadRepository(services, repository.id)
            }}
            onFocus={() => {
              if (!disabled) void preloadRepository(services, repository.id)
            }}
            onClick={() => select({ projectId: project.id, repositoryId: repository.id })}
          >
            <GitBranch size={16} strokeWidth={1.65} aria-hidden />
            <span className="min-w-0 flex-1 truncate">{repository.name}</span>
            {waiting.some((item) => item.appId === repository.id) && (
              <span className="text-[10px] tabular-nums text-muted">
                {waiting.filter((item) => item.appId === repository.id).length}
              </span>
            )}
          </SidebarItem>
        ))
      )}
      <SidebarItem
        className="mt-6"
        aria-current={managing ? 'page' : undefined}
        disabled={disabled}
        onClick={manage}
      >
        <Folder size={16} strokeWidth={1.65} aria-hidden /> Manage projects
      </SidebarItem>
    </nav>
  )
}

export function CodeProjects({
  accountId,
  projects,
  active,
  select,
  manage,
  loading,
  error,
  retry,
  changeView,
}: {
  accountId: string
  projects: Project[]
  active: CodeLocation | null
  select: (location: CodeLocation | null) => void
  manage: () => void
  loading: boolean
  error: boolean
  retry: () => void
  changeView?: (view: CodeHomeView) => void
}) {
  const services = useRepositoryServices()
  const [filter, setFilter] = useRepositoryPreference(
    accountId,
    'repository-filter',
    '',
    stringPreference,
  )
  const heading = useRef<HTMLHeadingElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  function clearFilter() {
    setFilter('')
    searchInput.current?.focus({ preventScroll: true })
  }
  const rows = useRef(new Map<string, HTMLButtonElement>())
  const repositories = codeRepositories(projects)
  const matching = repositories.filter(({ project, repository }) =>
    `${project.name} ${repository.owner}/${repository.name} ${repository.description ?? ''}`
      .toLowerCase()
      .includes(filter.trim().toLowerCase()),
  )
  const opened = repositories.find(
    ({ project, repository }) =>
      project.id === active?.projectId && repository.id === active.repositoryId,
  )
  if (opened)
    return (
      <RepositoryWorkspace
        key={`${opened.project.id}:${opened.repository.id}`}
        repository={opened.repository}
        projectName={opened.project.name}
        link={{ accountId, projectId: opened.project.id }}
        target={active ?? undefined}
        backLabel="All repositories"
        openHome={
          changeView
            ? (view) => {
                select(null)
                changeView(view)
              }
            : undefined
        }
        close={() => {
          select(null)
          requestAnimationFrame(() =>
            (
              rows.current.get(`${opened.project.id}:${opened.repository.id}`) ?? heading.current
            )?.focus({ preventScroll: true }),
          )
        }}
      />
    )
  return (
    <section
      aria-label="Code workspace"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
    >
      <header className="flex shrink-0 items-center gap-2 px-5 pb-3 pt-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <h1
            ref={heading}
            tabIndex={-1}
            className="text-lg font-semibold text-strong focus:outline-none"
          >
            All repositories
          </h1>
          {!loading && !error && (
            <span className="text-[11px] tabular-nums text-muted">{repositories.length}</span>
          )}
        </div>
      </header>
      {!loading && !error && repositories.length > 0 && (
        <div className="shrink-0 border-b border-border-strong px-5 pb-3">
          <div className="input-group max-w-80">
            <Search size={14} aria-hidden />
            <input
              ref={searchInput}
              type="search"
              aria-label="Filter repositories"
              placeholder="Find a repository…"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && filter) {
                  event.stopPropagation()
                  clearFilter()
                }
              }}
              className="[&::-webkit-search-cancel-button]:appearance-none"
            />
            {filter && (
              <IconButton label="Clear repository filter" onClick={clearFilter}>
                <X size={13} aria-hidden />
              </IconButton>
            )}
          </div>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col overflow-auto">
        {loading ? (
          <LoadingState label="Loading repositories" className="px-6">
            {[0, 1, 2, 3].map((index) => (
              <div key={index} className="flex items-center gap-3 border-b border-border py-5">
                <i className="loading-avatar" />
                <div className="grid flex-1 gap-2">
                  <i className="loading-line" style={{ width: `${28 + index * 7}%` }} />
                  <i className="loading-line" style={{ width: '18%' }} />
                </div>
              </div>
            ))}
          </LoadingState>
        ) : error ? (
          <div role="alert" className="p-6 text-sm text-muted">
            Could not load repositories.{' '}
            <button type="button" onClick={retry} className="underline">
              Retry
            </button>
          </div>
        ) : repositories.length ? (
          matching.length ? (
            <ul aria-label="Repositories" className="p-2">
              {matching.map(({ project, repository }) => (
                <li key={`${project.id}:${repository.id}`}>
                  <RepositoryRow
                    repository={repository}
                    buttonRef={(node) => {
                      const key = `${project.id}:${repository.id}`
                      if (node) rows.current.set(key, node)
                      else rows.current.delete(key)
                    }}
                    project={project.name}
                    preload={() => void preloadRepository(services, repository.id)}
                    open={() => select({ projectId: project.id, repositoryId: repository.id })}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <div
              role="status"
              className="grid justify-items-center gap-3 p-10 text-center text-xs text-muted"
            >
              <p>No matching repositories.</p>
              <button
                type="button"
                onClick={clearFilter}
                className="rounded-md px-3 py-1.5 hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent"
              >
                Clear filter
              </button>
            </div>
          )
        ) : (
          <div className="grid flex-1 content-center justify-items-center gap-3 p-8 text-center">
            <Terminal size={28} strokeWidth={1.3} className="text-muted" aria-hidden />
            <h2 className="text-sm font-medium">A home for your code</h2>
            <p className="max-w-70 text-xs leading-relaxed text-muted">
              Link a repository to a project to open files, review changes, and run tasks here.
            </p>
            <button
              type="button"
              onClick={manage}
              className="mt-2 rounded-md border border-border-strong px-3 py-2 text-xs hover:bg-hover focus-visible:outline-2"
            >
              Open projects
            </button>
          </div>
        )}
      </div>
    </section>
  )
}

function RepositoryRow({
  repository,
  project,
  open,
  buttonRef,
  preload,
}: {
  repository: Repository
  project: string
  open: () => void
  buttonRef?: Ref<HTMLButtonElement>
  preload: () => void
}) {
  return (
    <button
      type="button"
      onClick={open}
      onPointerEnter={preload}
      onFocus={preload}
      ref={buttonRef}
      className="group flex w-full min-w-0 items-center gap-3 rounded-md px-3 py-2.5 text-left hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent"
    >
      <GitBranch size={17} strokeWidth={1.65} className="shrink-0 text-muted" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-medium text-strong">{repository.name}</span>
        <span className="mt-1 block truncate text-[11px] text-muted">
          {repository.owner} / {repository.name}
        </span>
        {repository.description && (
          <span className="mt-1 block truncate text-xs text-muted">{repository.description}</span>
        )}
      </span>
      <span className="max-w-[30%] truncate text-[11px] text-muted">{project}</span>
      <ChevronRight size={14} className="shrink-0 text-muted group-hover:text-strong" aria-hidden />
    </button>
  )
}
