import type { LocalRepositoryStatus, RepositoryTask } from '@inlark/core'
import {
  Check,
  ChevronRight,
  AlertCircle,
  GitBranch,
  LoaderCircle,
  Plus,
  Search,
  Terminal,
} from '@inlark/ui/icons'
import { useRef, type RefObject } from 'react'
import { useRepositoryPreference } from './useRepositoryPreference'
import {
  taskFilters,
  taskGroup,
  taskHasFollowUp,
  taskSummary,
  taskUpdatedAt,
  tasksForOverview,
  type TaskFilter,
} from './task-overview'
import { taskStateLabel } from './task-model'

const stateLabel = (task: RepositoryTask) =>
  task.state === 'running'
    ? 'In progress'
    : task.state === 'completed'
      ? 'Completed'
      : taskStateLabel(task.state)
const updated = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})

export function TaskOverview({
  repositoryId,
  tasks,
  loading,
  error,
  busy,
  status,
  open,
  create,
  retry,
  root,
  hasDraft,
}: {
  hasDraft: boolean
  repositoryId: string
  tasks: RepositoryTask[]
  loading: boolean
  error: boolean
  busy: boolean
  status: LocalRepositoryStatus
  open: (id: string) => void
  create: () => void
  retry: () => void
  root: RefObject<HTMLElement | null>
}) {
  const [filter, setFilter] = useRepositoryPreference<TaskFilter>(
    repositoryId,
    'task-filter',
    'all',
    (value): value is TaskFilter => taskFilters.some((filter) => filter.id === value),
  )
  const [query, setQuery] = useRepositoryPreference<string>(
    repositoryId,
    'task-search',
    '',
    (value): value is string => typeof value === 'string' && value.length <= 200,
  )
  const search = useRef<HTMLInputElement>(null)
  const visible = tasksForOverview(tasks, filter, query)
  const counts = tasks.reduce<Record<TaskFilter, number>>(
    (counts, task) => {
      counts.all++
      counts[taskGroup(task)]++
      return counts
    },
    { all: 0, running: 0, queued: 0, attention: 0, completed: 0 },
  )
  function reset() {
    setFilter('all')
    setQuery('')
  }
  return (
    <section
      ref={root}
      tabIndex={-1}
      className="repo-task-overview"
      aria-label="Repository tasks overview"
      onKeyDown={(event) => {
        if (
          event.key === '/' &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey &&
          !event.shiftKey &&
          !(
            event.target instanceof Element &&
            event.target.closest('input, textarea, [contenteditable]')
          )
        ) {
          event.preventDefault()
          search.current?.focus()
        }
      }}
    >
      <header className="repo-task-overview-heading">
        <div>
          <h2>
            Tasks <span>{tasks.length}</span>
          </h2>
        </div>
        <button type="button" className="repo-codex-primary" disabled={busy} onClick={create}>
          <Plus size={14} aria-hidden /> {hasDraft ? 'Resume draft' : 'New task'}
        </button>
      </header>
      <div className="repo-task-overview-toolbar">
        <div className="repo-task-filters" role="group" aria-label="Filter tasks by status">
          {taskFilters.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
            >
              {label}
              <span>{counts[id]}</span>
            </button>
          ))}
        </div>
        <label className="input-group repo-task-search">
          <Search size={14} aria-hidden />
          <input
            ref={search}
            aria-label="Search tasks"
            placeholder="Search tasks…"
            maxLength={200}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <kbd>/</kbd>
        </label>
      </div>
      <div className="repo-task-table-wrap">
        {loading ? (
          <div className="repo-task-loading" role="status">
            <span className="sr-only">Loading tasks…</span>
            {[0, 1, 2, 3].map((index) => (
              <div className="repo-task-skeleton" key={index} aria-hidden>
                <i />
                <i />
                <i />
              </div>
            ))}
          </div>
        ) : !tasks.length && !error ? (
          <div className="repo-task-overview-empty">
            <Terminal size={28} strokeWidth={1.4} aria-hidden />
            <h3>No tasks yet</h3>
            <p>Create a task to start a conversation with Codex.</p>
            <button type="button" className="repo-codex-primary" disabled={busy} onClick={create}>
              <Plus size={14} aria-hidden /> {hasDraft ? 'Resume draft' : 'New task'}
            </button>
          </div>
        ) : !visible.length && tasks.length > 0 ? (
          <div className="repo-task-overview-empty">
            <Search size={24} strokeWidth={1.4} aria-hidden />
            <h3>No tasks found</h3>
            <p>
              {query.trim()
                ? 'Try another search or status.'
                : 'There are no tasks with this status.'}
            </p>
            <button type="button" className="repo-task-reset" onClick={reset}>
              Show all tasks
            </button>
          </div>
        ) : !tasks.length && error ? (
          <div className="repo-task-overview-empty">
            <AlertCircle size={26} aria-hidden />
            <h3>Tasks couldn’t be loaded</h3>
            <button type="button" className="repo-task-reset" onClick={retry}>
              Try again
            </button>
          </div>
        ) : (
          <table className="repo-task-table" aria-label="Repository tasks">
            <thead>
              <tr>
                <th scope="col">Task</th>
                <th scope="col">Status</th>
                <th scope="col">Branch</th>
                <th scope="col">Last activity</th>
                <th scope="col">
                  <span className="sr-only">Open task</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((task) => (
                <tr
                  key={task.id}
                  data-state={task.state}
                  onClick={() => {
                    if (!busy) open(task.id)
                  }}
                >
                  <td>
                    <div className="repo-task-title-cell">
                      <span className="repo-task-status-icon" data-state={task.state}>
                        {task.state === 'running' ? (
                          <LoaderCircle size={16} className="repo-codex-spinner" aria-hidden />
                        ) : task.state === 'completed' ? (
                          <Check size={16} aria-hidden />
                        ) : taskGroup(task) === 'attention' ? (
                          <AlertCircle size={16} aria-hidden />
                        ) : (
                          <Terminal size={16} aria-hidden />
                        )}
                      </span>
                      <div>
                        <button
                          type="button"
                          data-task-id={task.id}
                          className="repo-task-open"
                          disabled={busy}
                          title={task.title}
                          onClick={(event) => {
                            event.stopPropagation()
                            open(task.id)
                          }}
                        >
                          {task.title}
                        </button>
                        <p title={taskSummary(task)}>{taskSummary(task)}</p>
                      </div>
                    </div>
                  </td>
                  <td>
                    <span className="repo-task-status" data-state={task.state}>
                      {stateLabel(task)}
                    </span>
                    {taskHasFollowUp(task) && (
                      <span className="repo-task-follow-up">Follow-up queued</span>
                    )}
                  </td>
                  <td>
                    <span className="repo-task-branch" title={task.path}>
                      <GitBranch size={12} aria-hidden />
                      <span>{task.branch ?? 'Detached HEAD'}</span>
                    </span>
                    {(task.path !== status.path || task.branch !== status.branch) && (
                      <span className="repo-task-other-checkout">Other checkout</span>
                    )}
                  </td>
                  <td>
                    <time dateTime={new Date(taskUpdatedAt(task)).toISOString()}>
                      {updated.format(taskUpdatedAt(task))}
                    </time>
                  </td>
                  <td>
                    <ChevronRight size={14} className="repo-task-row-arrow" aria-hidden />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <footer className="repo-task-overview-footer">
        <span>
          <GitBranch size={12} aria-hidden /> {status.branch ?? 'Detached HEAD'}
        </span>
        <span>
          {visible.length} of {tasks.length} tasks
        </span>
        {counts.running > 0 && (
          <span className="repo-task-running-note">
            <LoaderCircle size={12} className="repo-codex-spinner" aria-hidden /> Work continues
            when you leave
          </span>
        )}
      </footer>
    </section>
  )
}
