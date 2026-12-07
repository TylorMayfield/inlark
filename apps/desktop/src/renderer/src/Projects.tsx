import { invoke } from '@tauri-apps/api/core'
import { Folder, Link2, Mail, Plus, Trash2 } from '@inlark/ui/icons'
import { useEffect, useRef, useState } from 'react'
import { ContextMenuTarget, Modal } from '@inlark/ui'
import { copyContextText } from './ContextMenus'
import { repositoryReference, type Repository, type RepositoryReference } from '@inlark/core'
import { ProjectRepositories } from './repositories/ProjectRepositories'
import { RepositoryWorkspace } from './repositories/RepositoryWorkspace'
import { useRepositoryPreference } from './repositories/useRepositoryPreference'
import { RepositoryLinkDialog } from './repositories/RepositoryLinkDialog'

export type ProjectItem = { kind: 'conversation'; threadKey: string; subject: string }
export type Project = {
  id: string
  name: string
  items: ProjectItem[]
  repositories?: Repository[]
}
export type Directory = { projects: Project[] }
type Edit =
  | { kind: 'create'; id: string; name: string }
  | { kind: 'rename'; projectId: string; name: string }
  | { kind: 'delete'; projectId: string }
  | { kind: 'unlink'; projectId: string; threadKey: string }
  | { kind: 'unlinkRepository'; projectId: string; repositoryId: string }

const errorText = (error: unknown, fallback: string) =>
  typeof error === 'string' && error.length < 240 ? error : fallback

export const projectCommands = {
  list: (accountId: string) => invoke<Directory>('projects_list', { accountId }),
  edit: (accountId: string, edit: Edit) => invoke<Directory>('projects_edit', { accountId, edit }),
  link: (accountId: string, projectId: string, emailId: string, subject: string) =>
    invoke<Directory>('projects_link', { accountId, projectId, emailId, subject }),
  open: (accountId: string, projectId: string, threadKey: string) =>
    invoke<string>('projects_open', { accountId, projectId, threadKey }),
  linkRepository: (accountId: string, projectId: string, reference: RepositoryReference) =>
    invoke<Directory>('projects_link_repository', {
      accountId,
      projectId,
      reference: repositoryReference(reference),
    }),
}

const button =
  'rounded-md border border-border-strong px-3 py-1.5 text-xs font-medium hover:bg-hover focus-visible:outline-2 disabled:opacity-40'
const input =
  'w-full rounded-md border border-border-strong bg-raised px-3 py-2 text-sm focus-visible:outline-2'

export function ProjectsPanel({
  accountId,
  revision = 0,
  activeId,
  onSelect,
  onOpen,
  openIntegrations,
  onWorkspaceOpen,
  onRepositoryOpen,
  onDirectoryChange,
  commands = projectCommands,
  scope = 'mail',
}: {
  accountId: string
  scope?: 'mail' | 'code'
  revision?: number
  activeId: string
  onSelect: (id: string) => void
  onOpen: (emailId: string) => void
  openIntegrations?: () => void
  onWorkspaceOpen?: () => void
  onRepositoryOpen?: (projectId: string, repositoryId: string) => void
  onDirectoryChange?: (directory: Directory) => void
  commands?: typeof projectCommands
}) {
  const [workspace, setWorkspace] = useRepositoryPreference<{
    projectId: string
    repositoryId: string
  } | null>(
    accountId,
    'active-repository',
    null,
    (v): v is { projectId: string; repositoryId: string } | null =>
      v === null ||
      (typeof v === 'object' &&
        'projectId' in v &&
        typeof v.projectId === 'string' &&
        'repositoryId' in v &&
        typeof v.repositoryId === 'string'),
  )
  const panelRoot = useRef<HTMLElement>(null)
  const [directory, setDirectory] = useState<Directory>()
  const [mode, setMode] = useState<'create' | 'rename' | 'delete'>()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [repositoryDialog, setRepositoryDialog] = useState(false)
  const repositoryOpener = useRef<HTMLElement | null>(null)
  function closeRepositoryDialog() {
    setRepositoryDialog(false)
    requestAnimationFrame(() => {
      const opener = repositoryOpener.current
      if (opener?.isConnected && !opener.closest('[inert]')) opener.focus({ preventScroll: true })
    })
  }
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const projects = directory?.projects ?? []
  const project =
    projects.find((p) => p.id === ((!onRepositoryOpen && workspace?.projectId) || activeId)) ??
    projects[0]

  useEffect(() => {
    let alive = true
    setError('')
    void commands.list(accountId).then(
      (next) => {
        if (alive) setDirectory(next)
      },
      (err) => {
        if (alive) setError(errorText(err, 'Could not load projects.'))
      },
    )
    return () => {
      alive = false
    }
  }, [accountId, reload, revision, commands])

  async function change(edit: Edit) {
    setBusy(true)
    setError('')
    try {
      const next = await commands.edit(accountId, edit)
      setDirectory(next)
      onDirectoryChange?.(next)
      if (edit.kind === 'create') onSelect(edit.id)
      if (edit.kind === 'delete') onSelect('')
      setMode(undefined)
    } catch (err) {
      setError(errorText(err, 'Could not update the project.'))
    } finally {
      setBusy(false)
    }
  }

  async function open(item: ProjectItem) {
    if (!project) return
    setBusy(true)
    setError('')
    try {
      onSelect(project.id)
      const emailId = await commands.open(accountId, project.id, item.threadKey)
      if (mounted.current) onOpen(emailId)
    } catch (err) {
      setError(errorText(err, 'Could not reopen the linked conversation.'))
    } finally {
      setBusy(false)
    }
  }

  async function linkRepository(reference: RepositoryReference) {
    if (!project) throw new Error('This project is unavailable.')
    setBusy(true)
    try {
      const next = await commands.linkRepository(accountId, project.id, reference)
      if (mounted.current) {
        setDirectory(next)
        onDirectoryChange?.(next)
      }
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  const activeRepository =
    workspace?.projectId === project?.id
      ? project?.repositories?.find((repository) => repository.id === workspace.repositoryId)
      : undefined
  if (activeRepository && !onRepositoryOpen)
    return (
      <RepositoryWorkspace
        key={activeRepository.id}
        repository={activeRepository}
        projectName={project!.name}
        close={() => {
          setWorkspace(null)
          requestAnimationFrame(() => {
            const trigger = panelRoot.current?.querySelector<HTMLButtonElement>(
              `[data-repository-id="${activeRepository.id}"]`,
            )
            ;(trigger ?? panelRoot.current)?.focus({ preventScroll: true })
          })
        }}
      />
    )
  return (
    <section
      ref={panelRoot}
      tabIndex={-1}
      aria-label={scope === 'code' ? 'Manage code projects' : 'Projects'}
      className="flex min-h-0 min-w-0 flex-col overflow-auto"
    >
      <header className="flex items-start justify-between gap-4 border-b border-border-strong px-5 py-4">
        <div>
          <h2 className="text-lg font-semibold">
            {scope === 'code' ? 'Manage code projects' : 'Projects'}
          </h2>
          <p className="mt-1 text-xs text-muted">
            {scope === 'code'
              ? 'Organize your repositories into projects.'
              : 'Keep conversations about the same work together.'}
          </p>
        </div>
        <button
          type="button"
          className={button + ' inline-flex shrink-0 items-center gap-1.5'}
          disabled={busy || !directory}
          onClick={() => {
            setMode('create')
            setName('')
            setError('')
          }}
        >
          <Plus size={14} aria-hidden /> New project
        </button>
      </header>
      {error && (
        <div className="border-b border-border-strong px-5 py-3 text-xs text-muted" role="alert">
          {error}
          {!directory && (
            <button
              type="button"
              className={button + ' ml-2'}
              onClick={() => {
                setError('')
                setReload((n) => n + 1)
              }}
            >
              Retry
            </button>
          )}
        </div>
      )}
      {(mode === 'create' || mode === 'rename') && (
        <form
          className="flex flex-wrap items-end gap-2 border-b border-border-strong px-5 py-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (!name.trim() || busy) return
            if (mode === 'create') void change({ kind: 'create', id: crypto.randomUUID(), name })
            else if (project) void change({ kind: 'rename', projectId: project.id, name })
          }}
        >
          <label className="grid min-w-40 max-w-md flex-1 gap-1.5 text-xs text-muted">
            Project name
            <input
              className={input}
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
              maxLength={100}
              autoFocus
              required
            />
          </label>
          <button type="submit" disabled={busy || !name.trim()} className={button + ' bg-raised'}>
            {mode === 'create' ? 'Create project' : 'Save name'}
          </button>
          <button
            type="button"
            disabled={busy}
            className={button}
            onClick={() => setMode(undefined)}
          >
            Cancel
          </button>
        </form>
      )}
      {!directory && !error ? (
        <p className="p-5 text-xs text-muted" role="status">
          Loading projects…
        </p>
      ) : null}
      {directory && !projects.length ? (
        <div className="grid justify-items-start gap-2 px-5 py-8">
          <Folder size={22} className="text-muted" aria-hidden />
          <p className="text-sm font-medium">No projects yet</p>
          <p className="text-xs text-muted">
            {scope === 'code'
              ? 'Create a project, then link a repository.'
              : 'Create a project, then use Link to project in a conversation.'}
          </p>
        </div>
      ) : project ? (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(120px,1fr)_minmax(0,3fr)]">
          <div
            aria-label="Project list"
            className="grid content-start gap-1 border-r border-border-strong p-3"
          >
            {projects.map((item) => (
              <ContextMenuTarget
                key={item.id}
                label="Project actions"
                items={[
                  {
                    label: 'Open project',
                    icon: <Folder size={14} />,
                    disabled: busy,
                    onSelect: () => {
                      onSelect(item.id)
                      setMode(undefined)
                      setError('')
                    },
                  },
                  {
                    label: 'Rename project…',
                    disabled: busy,
                    onSelect: () => {
                      onSelect(item.id)
                      setName(item.name)
                      setMode('rename')
                    },
                  },
                  { label: 'Copy project name', onSelect: () => copyContextText(item.name) },
                  { separator: true },
                  {
                    label: 'Delete project…',
                    icon: <Trash2 size={14} />,
                    danger: true,
                    disabled: busy,
                    onSelect: () => {
                      onSelect(item.id)
                      setMode('delete')
                    },
                  },
                ]}
              >
                <button
                  type="button"
                  key={item.id}
                  aria-pressed={project.id === item.id}
                  disabled={busy}
                  className={`flex min-w-0 items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-hover focus-visible:outline-2 ${project.id === item.id ? 'bg-selected font-semibold text-strong' : 'text-muted'}`}
                  onClick={() => {
                    onSelect(item.id)
                    setMode(undefined)
                    setError('')
                  }}
                >
                  <Folder size={14} className="shrink-0" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{item.name}</span>
                  <span className="tabular-nums">
                    {scope === 'code' ? (item.repositories?.length ?? 0) : item.items.length}
                  </span>
                </button>
              </ContextMenuTarget>
            ))}
          </div>
          <div className="min-w-0 p-4">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="truncate text-base font-semibold">{project.name}</h3>
                <p className="text-xs text-muted">
                  {scope === 'code'
                    ? `${project.repositories?.length ?? 0} linked repositories`
                    : `${project.items.length} linked ${project.items.length === 1 ? 'conversation' : 'conversations'}`}
                </p>
              </div>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() => {
                    setName(project.name)
                    setMode('rename')
                  }}
                >
                  Rename
                </button>
                <button
                  type="button"
                  aria-label="Delete project"
                  className={button}
                  disabled={busy}
                  onClick={() => setMode('delete')}
                >
                  <Trash2 size={14} aria-hidden />
                </button>
              </div>
            </div>
            {mode === 'delete' && (
              <div
                role="group"
                aria-label="Confirm project deletion"
                className="mb-3 grid gap-2 rounded-md border border-border-strong px-3 py-2"
              >
                <p className="text-xs text-muted">
                  Delete this project and its links? Emails and local repository files are kept.
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className={button}
                    disabled={busy}
                    onClick={() => void change({ kind: 'delete', projectId: project.id })}
                  >
                    Delete project and links
                  </button>
                  <button
                    type="button"
                    className={button}
                    disabled={busy}
                    onClick={() => setMode(undefined)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
            <ProjectRepositories
              key={project.id}
              repositories={project.repositories ?? []}
              disabled={busy}
              openWorkspace={(repository) => {
                if (onRepositoryOpen) {
                  onRepositoryOpen(project.id, repository.id)
                  return
                }
                onWorkspaceOpen?.()
                setWorkspace({ projectId: project.id, repositoryId: repository.id })
              }}
              add={() => {
                repositoryOpener.current =
                  document.activeElement instanceof HTMLElement ? document.activeElement : null
                setRepositoryDialog(true)
              }}
              unlink={(repository) =>
                change({
                  kind: 'unlinkRepository',
                  projectId: project.id,
                  repositoryId: repository.id,
                })
              }
            />
            {scope === 'mail' && (
              <>
                <h4 className="mb-3 text-[12px] font-medium text-secondary">Conversations</h4>
                {!project.items.length ? (
                  <p className="text-xs text-muted">No conversations linked yet.</p>
                ) : (
                  <ul className="divide-y divide-border-strong rounded-md border border-border-strong">
                    {project.items.map((item) => (
                      <ContextMenuTarget
                        key={item.threadKey}
                        label="Linked conversation actions"
                        items={[
                          {
                            label: 'Open conversation',
                            icon: <Mail size={14} />,
                            disabled: busy,
                            onSelect: () => open(item),
                          },
                          {
                            label: 'Copy subject',
                            onSelect: () => copyContextText(item.subject || '(No subject)'),
                          },
                          {
                            label: 'Unlink from project',
                            icon: <Link2 size={14} />,
                            disabled: busy,
                            onSelect: () =>
                              change({
                                kind: 'unlink',
                                projectId: project.id,
                                threadKey: item.threadKey,
                              }),
                          },
                        ]}
                      >
                        <li className="flex min-w-0 items-center gap-1 px-2">
                          <button
                            type="button"
                            className="flex min-w-0 flex-1 items-center gap-2 rounded px-2 py-2.5 text-left text-sm hover:bg-hover focus-visible:outline-2"
                            disabled={busy}
                            onClick={() => void open(item)}
                          >
                            <Mail size={14} className="shrink-0 text-muted" aria-hidden />
                            <span className="truncate">{item.subject || '(No subject)'}</span>
                          </button>
                          <button
                            type="button"
                            aria-label={'Unlink ' + (item.subject || 'conversation')}
                            disabled={busy}
                            className="shrink-0 rounded-md px-2 py-1.5 text-xs text-muted hover:bg-hover focus-visible:outline-2"
                            onClick={() =>
                              void change({
                                kind: 'unlink',
                                projectId: project.id,
                                threadKey: item.threadKey,
                              })
                            }
                          >
                            Unlink
                          </button>
                        </li>
                      </ContextMenuTarget>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </div>
      ) : null}
      {repositoryDialog && project && (
        <RepositoryLinkDialog
          key={project.id}
          projectName={project.name}
          linked={project.repositories ?? []}
          link={linkRepository}
          close={closeRepositoryDialog}
          openSettings={openIntegrations}
        />
      )}
    </section>
  )
}

export function ProjectLinkDialog({
  accountId,
  emailId,
  subject,
  onLinked,
  close,
}: {
  accountId: string
  emailId: string
  subject: string
  onLinked: (name: string) => void
  close: () => void
}) {
  const [projects, setProjects] = useState<Project[]>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let active = true
    setProjects(undefined)
    setError('')
    void projectCommands.list(accountId).then(
      (directory) => {
        if (active) setProjects(directory.projects)
      },
      (err) => {
        if (active) setError(errorText(err, 'Could not load projects.'))
      },
    )
    return () => {
      active = false
    }
  }, [accountId, revision])

  async function link(project: Project) {
    setBusy(true)
    setError('')
    try {
      await projectCommands.link(accountId, project.id, emailId, subject)
      onLinked(project.name)
      close()
    } catch (err) {
      setError(errorText(err, 'Could not link the conversation.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
      title="Link to project"
      description="Keep this conversation with the rest of your project."
    >
      <p className="mb-4 truncate text-sm text-muted">{subject || '(No subject)'}</p>
      <div className="grid gap-1" aria-label="Choose a project" aria-busy={busy}>
        {error && (
          <p className="text-muted" role="alert">
            {error}
          </p>
        )}
        {!projects && !error && (
          <p className="text-muted" role="status">
            Loading projects…
          </p>
        )}
        {!projects && error && (
          <button type="button" className={button} onClick={() => setRevision((n) => n + 1)}>
            Retry loading projects
          </button>
        )}
        {projects?.length === 0 && (
          <p className="text-sm text-muted">
            Create a project in the sidebar, then link this conversation here.
          </p>
        )}
        {projects?.map((project) => (
          <button
            type="button"
            key={project.id}
            disabled={busy}
            className="flex min-w-0 items-center gap-2 rounded-md px-3 py-2.5 text-left text-sm hover:bg-hover focus-visible:outline-2 disabled:opacity-40"
            onClick={() => void link(project)}
          >
            <Folder size={16} className="shrink-0 text-muted" aria-hidden />
            <span className="truncate">{project.name}</span>
          </button>
        ))}
      </div>
    </Modal>
  )
}
