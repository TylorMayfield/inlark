import { invoke } from '@tauri-apps/api/core'
import { Folder, Link2, Mail, Plus, Trash2 } from '@inlark/ui/icons'
import { useEffect, useRef, useState } from 'react'

export type ProjectItem = { kind: 'conversation'; threadKey: string; subject: string }
export type Project = { id: string; name: string; items: ProjectItem[] }
type Directory = { projects: Project[] }
type Edit =
  | { kind: 'create'; id: string; name: string }
  | { kind: 'rename'; projectId: string; name: string }
  | { kind: 'delete'; projectId: string }
  | { kind: 'unlink'; projectId: string; threadKey: string }

const errorText = (error: unknown, fallback: string) =>
  typeof error === 'string' && error.length < 240 ? error : fallback

export const projectCommands = {
  list: (accountId: string) => invoke<Directory>('projects_list', { accountId }),
  edit: (accountId: string, edit: Edit) => invoke<Directory>('projects_edit', { accountId, edit }),
  link: (accountId: string, projectId: string, emailId: string, subject: string) =>
    invoke<Directory>('projects_link', { accountId, projectId, emailId, subject }),
  open: (accountId: string, projectId: string, threadKey: string) =>
    invoke<string>('projects_open', { accountId, projectId, threadKey }),
}

const button =
  'rounded-md border border-border-strong px-3 py-1.5 text-xs font-medium hover:bg-hover focus-visible:outline-2 disabled:opacity-40'
const input =
  'w-full rounded-md border border-border-strong bg-raised px-3 py-2 text-sm focus-visible:outline-2'

export function ProjectsPanel({
  accountId,
  activeId,
  onSelect,
  onOpen,
}: {
  accountId: string
  activeId: string
  onSelect: (id: string) => void
  onOpen: (emailId: string) => void
}) {
  const [directory, setDirectory] = useState<Directory>()
  const [mode, setMode] = useState<'create' | 'rename' | 'delete'>()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const projects = directory?.projects ?? []
  const project = projects.find((p) => p.id === activeId) ?? projects[0]

  useEffect(() => {
    let alive = true
    void projectCommands.list(accountId).then(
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
  }, [accountId, reload])

  async function change(edit: Edit) {
    setBusy(true)
    setError('')
    try {
      const next = await projectCommands.edit(accountId, edit)
      setDirectory(next)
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
      const emailId = await projectCommands.open(accountId, project.id, item.threadKey)
      if (mounted.current) onOpen(emailId)
    } catch (err) {
      setError(errorText(err, 'Could not reopen the linked conversation.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-label="Projects" className="flex min-h-0 min-w-0 flex-col overflow-auto">
      <header className="flex items-start justify-between gap-4 border-b border-border-strong px-5 py-4">
        <div>
          <h2 className="text-lg font-semibold">Projects</h2>
          <p className="mt-1 text-xs text-muted">
            Keep conversations about the same work together.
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
            Create a project, then use Link to project in a conversation.
          </p>
        </div>
      ) : project ? (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(120px,1fr)_minmax(0,3fr)]">
          <div
            aria-label="Project list"
            className="grid content-start gap-1 border-r border-border-strong p-3"
          >
            {projects.map((item) => (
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
                <span className="tabular-nums">{item.items.length}</span>
              </button>
            ))}
          </div>
          <div className="min-w-0 p-4">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="truncate text-base font-semibold">{project.name}</h3>
                <p className="text-xs text-muted">
                  {project.items.length} linked{' '}
                  {project.items.length === 1 ? 'conversation' : 'conversations'}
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
                  Delete this project and its links? Your emails stay in Gmail.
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
            {!project.items.length ? (
              <p className="text-xs text-muted">No conversations linked yet.</p>
            ) : (
              <ul className="divide-y divide-border-strong rounded-md border border-border-strong">
                {project.items.map((item) => (
                  <li className="flex min-w-0 items-center gap-1 px-2" key={item.threadKey}>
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
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}
    </section>
  )
}

export function ProjectLink({
  accountId,
  emailId,
  subject,
  onLinked,
}: {
  accountId: string
  emailId: string
  subject: string
  onLinked: (name: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [projects, setProjects] = useState<Project[]>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function toggle() {
    if (open) {
      setOpen(false)
      return
    }
    setOpen(true)
    setProjects(undefined)
    setError('')
    try {
      setProjects((await projectCommands.list(accountId)).projects)
    } catch (err) {
      setError(errorText(err, 'Could not load projects.'))
    }
  }

  async function link(project: Project) {
    setBusy(true)
    setError('')
    try {
      await projectCommands.link(accountId, project.id, emailId, subject)
      setOpen(false)
      onLinked(project.name)
    } catch (err) {
      setError(errorText(err, 'Could not link the conversation.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="relative mb-3">
      <button
        type="button"
        className={button + ' inline-flex items-center gap-1.5'}
        aria-expanded={open}
        disabled={busy}
        onClick={() => void toggle()}
      >
        <Link2 size={13} aria-hidden /> Link to project
      </button>
      {open && (
        <div
          className="absolute z-20 mt-1 grid min-w-40 max-w-full gap-1 rounded-md border border-border-strong bg-raised p-2 text-xs shadow-lg"
          aria-label="Choose a project"
        >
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
          {projects?.length === 0 && (
            <p className="text-muted">Create a project in the sidebar first.</p>
          )}
          {projects?.map((project) => (
            <button
              type="button"
              key={project.id}
              disabled={busy}
              className="truncate rounded px-2 py-1.5 text-left hover:bg-hover focus-visible:outline-2"
              onClick={() => void link(project)}
            >
              {project.name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
