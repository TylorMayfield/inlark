import { useState, useRef } from 'react'
import { ArrowLeft, Check, Terminal } from '@inlark/ui/icons'
import type { Project } from '../Projects'
import { codeRepositories } from '../CodeProjects'
import { TaskText } from '../repositories/TaskText'
import { useRepositoryPreference } from '../repositories/useRepositoryPreference'
import {
  blankTask,
  codeSections,
  localDate,
  repeats,
  validateDraft,
  type TaskDraft,
  type WorkspaceTask,
} from './model'

export function TaskEditor({
  task,
  projects,
  accountId,
  busy,
  save,
  close,
}: {
  task?: WorkspaceTask
  projects: Project[]
  accountId: string
  busy: boolean
  save: (draft: TaskDraft, version?: number) => Promise<boolean>
  close: () => void
}) {
  const [draft, setDraft] = useRepositoryPreference<(TaskDraft & { baseVersion?: number }) | null>(
    'workspace-tasks',
    `draft:${task?.id ?? 'new'}`,
    task ? { ...task, baseVersion: task.version } : blankTask(),
    (value): value is (TaskDraft & { baseVersion?: number }) | null => {
      if (value === null) return true
      if (!value || typeof value !== 'object') return false
      const item = value as TaskDraft
      return (
        typeof item.title === 'string' &&
        typeof item.notes === 'string' &&
        typeof item.due === 'string' &&
        repeats.some(({ id }) => id === item.repeat) &&
        (item.code === null ||
          (typeof item.code === 'object' &&
            typeof item.code.repositoryId === 'string' &&
            typeof item.code.projectId === 'string' &&
            typeof item.code.label === 'string' &&
            codeSections.some(({ id }) => id === item.code?.section)))
      )
    },
  )
  const value = draft ?? task ?? blankTask()
  const [preview, setPreview] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  const repositories = codeRepositories(projects)
  const linked =
    value.code &&
    repositories.find(
      ({ project, repository }) =>
        project.id === value.code?.projectId && repository.id === value.code.repositoryId,
    )
  const baseVersion = useRef(draft?.baseVersion ?? task?.version)
  function patch(change: Partial<TaskDraft>) {
    setError('')
    setDraft({ ...value, ...change, baseVersion: baseVersion.current })
  }
  async function submit() {
    if (pending.current || busy) return
    pending.current = true
    try {
      validateDraft(value)
      if (await save(value, baseVersion.current)) setDraft(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save this task.')
    } finally {
      pending.current = false
    }
  }
  return (
    <form
      className="tasks-editor"
      aria-label={task ? 'Edit task' : 'New task'}
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
      onKeyDown={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
          event.preventDefault()
          void submit()
        }
      }}
    >
      <div className="tasks-detail-toolbar">
        <button type="button" className="tasks-quiet" disabled={busy} onClick={close}>
          <ArrowLeft size={14} aria-hidden /> {task ? 'Back to task' : 'All tasks'}
        </button>
        <span className="tasks-eyebrow">{task ? 'Edit task' : 'New task'}</span>
      </div>
      <div className="tasks-editor-fields">
        {task && baseVersion.current !== task.version && (
          <div className="tasks-editor-conflict" role="status">
            <p>This task has changed. Your draft is kept below.</p>
            <button
              type="button"
              className="tasks-secondary"
              disabled={busy}
              onClick={() => {
                baseVersion.current = task.version
                setDraft({ ...task, baseVersion: task.version })
                setError('')
              }}
            >
              Load latest task
            </button>
          </div>
        )}
        <label className="tasks-title-field">
          <span className="sr-only">Task title</span>
          <textarea
            autoFocus
            rows={2}
            required
            maxLength={160}
            placeholder="What needs doing?"
            value={value.title}
            disabled={busy}
            onChange={(event) => patch({ title: event.target.value })}
          />
        </label>
        <div className="tasks-properties">
          <label>
            <span>Due date</span>
            <input
              aria-label="Due date"
              type="date"
              value={value.due}
              disabled={busy}
              onChange={(event) => patch({ due: event.target.value })}
            />
          </label>
          <label>
            <span>Repeat</span>
            <select
              aria-label="Repeat"
              value={value.repeat}
              disabled={busy}
              onChange={(event) =>
                patch({
                  repeat: event.target.value as TaskDraft['repeat'],
                  due: value.due || (event.target.value !== 'none' ? localDate() : ''),
                })
              }
            >
              {repeats.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Code link</span>
            <select
              aria-label="Linked repository"
              value={
                linked
                  ? `${linked.project.id}:${linked.repository.id}`
                  : value.code
                    ? 'unavailable'
                    : ''
              }
              disabled={busy}
              onChange={(event) => {
                const selected = repositories.find(
                  ({ project, repository }) =>
                    `${project.id}:${repository.id}` === event.target.value,
                )
                patch({
                  code: selected
                    ? {
                        accountId,
                        projectId: selected.project.id,
                        repositoryId: selected.repository.id,
                        label: `${selected.repository.owner}/${selected.repository.name}`,
                        section: value.code?.section ?? 'changes',
                      }
                    : null,
                })
              }}
            >
              <option value="">No repository</option>
              {value.code && !linked && (
                <option value="unavailable">{value.code.label} (unavailable)</option>
              )}
              {repositories.map(({ project, repository }) => (
                <option
                  key={`${project.id}:${repository.id}`}
                  value={`${project.id}:${repository.id}`}
                >
                  {project.name} / {repository.name}
                </option>
              ))}
            </select>
          </label>
          {value.code && (
            <label>
              <span>Code section</span>
              <select
                aria-label="Linked Code section"
                value={value.code.section}
                disabled={busy}
                onChange={(event) =>
                  patch({
                    code: {
                      ...value.code!,
                      section: event.target.value as NonNullable<TaskDraft['code']>['section'],
                    },
                  })
                }
              >
                {codeSections.map(({ id, label }) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {value.repeat !== 'none' && (
          <p className="tasks-field-hint">Completing this task creates its next occurrence.</p>
        )}
        <div className="tasks-notes-heading">
          <label htmlFor="workspace-task-notes">Notes</label>
          <div role="group" aria-label="Notes mode">
            <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>
              Write
            </button>
            <button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>
              Preview
            </button>
          </div>
        </div>
        {preview ? (
          <div className="tasks-notes-preview">
            {value.notes ? (
              <TaskText text={value.notes} highlightCode />
            ) : (
              <p className="tasks-field-hint">Your notes will appear here.</p>
            )}
          </div>
        ) : (
          <textarea
            id="workspace-task-notes"
            className="tasks-notes-input"
            rows={10}
            maxLength={12000}
            value={value.notes}
            disabled={busy}
            onChange={(event) => patch({ notes: event.target.value })}
            placeholder={'Add a little context…\n\nUse Markdown and ```ts code blocks.'}
          />
        )}
        <p className="tasks-field-hint">
          <Terminal size={12} aria-hidden /> Markdown and syntax-highlighted code supported
        </p>
        {error && (
          <p className="tasks-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <footer className="tasks-detail-footer">
        <button
          type="button"
          className="tasks-quiet"
          disabled={busy}
          onClick={() => {
            setDraft(null)
            close()
          }}
        >
          Discard
        </button>
        <button type="submit" className="tasks-primary" disabled={busy || !value.title.trim()}>
          <Check size={14} aria-hidden />
          {busy ? 'Saving…' : task ? 'Save changes' : 'Create task'}
        </button>
      </footer>
    </form>
  )
}
