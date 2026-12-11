import type { LocalRepositoryStatus, RepositoryTask } from '@inlark/core'
import {
  Check,
  AlertCircle,
  GitBranch,
  LoaderCircle,
  Plus,
  Search,
  Sparkles,
  Terminal,
} from '@inlark/ui/icons'
import { useRef, useState, type RefObject } from 'react'
import { useRepositoryPreference } from './useRepositoryPreference'
import {
  taskGroup,
  taskHasFollowUp,
  taskSummary,
  taskUpdatedAt,
  tasksForOverview,
} from './task-overview'
import './plan.css'

type Group = ReturnType<typeof taskGroup>
/** The roadmap reads left to right: what is happening, what is coming, what is finished. */
const roadmap: { id: string; label: string; hint: string; groups: Group[] }[] = [
  { id: 'now', label: 'Now', hint: 'Nothing in progress.', groups: ['attention', 'running'] },
  { id: 'next', label: 'Next', hint: 'Nothing queued.', groups: ['queued'] },
  { id: 'done', label: 'Done', hint: 'Finished work shows up here.', groups: ['completed'] },
]
const owner = (group: Group) => (group === 'attention' ? 'you' : 'codex')
const ownerLabel: Record<Group, string> = {
  running: 'Codex is working',
  attention: 'Needs you',
  queued: 'Queued for Codex',
  completed: 'Done',
}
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
  const [query, setQuery] = useRepositoryPreference<string>(
    repositoryId,
    'task-search',
    '',
    (value): value is string => typeof value === 'string' && value.length <= 200,
  )
  const [order, setOrder] = useRepositoryPreference<string[]>(
    repositoryId,
    'plan-order',
    [],
    (value): value is string[] =>
      Array.isArray(value) && value.length <= 2000 && value.every((id) => typeof id === 'string'),
  )
  const [dragId, setDragId] = useState<string | null>(null)
  const [overId, setOverId] = useState<string | null>(null)
  const search = useRef<HTMLInputElement>(null)
  const rankOf = (id: string) => {
    const index = order.indexOf(id)
    return index < 0 ? Infinity : index
  }
  /** Move a card before `target` (or to the end of its column) within the same column. */
  function move(id: string, target: string | null, columnIds: string[]) {
    if (id === target) return
    const column = columnIds.filter((other) => other !== id)
    const at = target === null ? column.length : column.indexOf(target)
    if (at < 0) return
    column.splice(at, 0, id)
    const rest = order.filter((other) => !column.includes(other))
    setOrder([...column, ...rest])
  }
  function nudge(id: string, direction: -1 | 1, columnIds: string[]) {
    const index = columnIds.indexOf(id)
    const next = index + direction
    if (index < 0 || next < 0 || next >= columnIds.length) return
    const column = columnIds.slice()
    ;[column[index], column[next]] = [column[next], column[index]]
    setOrder([...column, ...order.filter((other) => !column.includes(other))])
  }
  const visible = tasksForOverview(tasks, 'all', query)
  const counts = tasks.reduce<Record<'all' | Group, number>>(
    (counts, task) => {
      counts.all++
      counts[taskGroup(task)]++
      return counts
    },
    { all: 0, running: 0, queued: 0, attention: 0, completed: 0 },
  )
  function reset() {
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
            Plan <span>{tasks.length}</span>
          </h2>
        </div>
        <button type="button" className="repo-codex-primary" disabled={busy} onClick={create}>
          <Plus size={14} aria-hidden /> {hasDraft ? 'Resume draft' : 'New feature'}
        </button>
      </header>
      <div className="repo-task-overview-toolbar">
        <p className="plan-summary">
          {counts.running > 0 && <span>{counts.running} with Codex</span>}
          {counts.attention > 0 && <span data-needs-you>{counts.attention} waiting on you</span>}
          {counts.queued > 0 && <span>{counts.queued} queued</span>}
          {counts.running + counts.attention + counts.queued === 0 && <span>All caught up</span>}
        </p>
        <label className="input-group repo-task-search">
          <Search size={14} aria-hidden />
          <input
            ref={search}
            aria-label="Search tasks"
            placeholder="Search…"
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
            <h3>Nothing planned yet</h3>
            <p>Describe a feature or a fix and it shows up here as a card.</p>
            <button type="button" className="repo-codex-primary" disabled={busy} onClick={create}>
              <Plus size={14} aria-hidden /> {hasDraft ? 'Resume draft' : 'New feature'}
            </button>
          </div>
        ) : !visible.length && tasks.length > 0 ? (
          <div className="repo-task-overview-empty">
            <Search size={24} strokeWidth={1.4} aria-hidden />
            <h3>No tasks found</h3>
            <p>{query.trim() ? 'Try another search.' : 'Nothing matches.'}</p>
            <button type="button" className="repo-task-reset" onClick={reset}>
              Clear search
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
          <div className="plan-roadmap">
            {roadmap.map(({ id, label, hint, groups }) => {
              const items = visible
                .filter((task) => groups.includes(taskGroup(task)))
                .sort(
                  (a, b) =>
                    groups.indexOf(taskGroup(a)) - groups.indexOf(taskGroup(b)) ||
                    rankOf(a.id) - rankOf(b.id),
                )
              const ids = items.map((task) => task.id)
              return (
                <section
                  className="plan-column"
                  key={id}
                  aria-label={label}
                  onDragOver={(event) => {
                    if (dragId && ids.includes(dragId)) event.preventDefault()
                  }}
                  onDrop={(event) => {
                    if (!dragId || !ids.includes(dragId)) return
                    event.preventDefault()
                    move(dragId, overId && ids.includes(overId) ? overId : null, ids)
                    setDragId(null)
                    setOverId(null)
                  }}
                >
                  <h3>
                    {label} <span>{items.length}</span>
                  </h3>
                  {items.length ? (
                    <ul className="plan-cards">
                      {items.map((task) => {
                        const group = taskGroup(task)
                        return (
                          <li
                            key={task.id}
                            data-dragging={dragId === task.id || undefined}
                            data-drop-target={
                              overId === task.id && dragId !== task.id ? true : undefined
                            }
                            draggable={!busy && !query.trim()}
                            onDragStart={(event) => {
                              event.dataTransfer.effectAllowed = 'move'
                              event.dataTransfer.setData('text/plain', task.id)
                              setDragId(task.id)
                            }}
                            onDragEnter={() => dragId && setOverId(task.id)}
                            onDragEnd={() => {
                              setDragId(null)
                              setOverId(null)
                            }}
                          >
                            <button
                              type="button"
                              data-task-id={task.id}
                              data-state={task.state}
                              data-owner={owner(group)}
                              className="plan-card"
                              disabled={busy}
                              aria-roledescription="draggable card"
                              title="Drag to reorder, or press Alt+↑ / Alt+↓"
                              onClick={() => open(task.id)}
                              onKeyDown={(event) => {
                                if (
                                  event.altKey &&
                                  (event.key === 'ArrowUp' || event.key === 'ArrowDown')
                                ) {
                                  event.preventDefault()
                                  nudge(task.id, event.key === 'ArrowUp' ? -1 : 1, ids)
                                  requestAnimationFrame(() =>
                                    root.current
                                      ?.querySelector<HTMLElement>(`[data-task-id="${task.id}"]`)
                                      ?.focus(),
                                  )
                                }
                              }}
                            >
                              <strong>{task.title}</strong>
                              <span className="plan-card-summary">{taskSummary(task)}</span>
                              <span className="plan-card-owner">
                                {group === 'running' ? (
                                  <LoaderCircle
                                    size={12}
                                    className="repo-codex-spinner"
                                    aria-hidden
                                  />
                                ) : group === 'completed' ? (
                                  <Check size={12} aria-hidden />
                                ) : group === 'attention' ? (
                                  <AlertCircle size={12} aria-hidden />
                                ) : (
                                  <Sparkles size={12} aria-hidden />
                                )}
                                {ownerLabel[group]}
                                {taskHasFollowUp(task) && ' · Follow-up queued'}
                                {(task.path !== status.path || task.branch !== status.branch) && (
                                  <span title={task.path}> · Other checkout</span>
                                )}
                                <time dateTime={new Date(taskUpdatedAt(task)).toISOString()}>
                                  {updated.format(taskUpdatedAt(task))}
                                </time>
                              </span>
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  ) : (
                    <p className="plan-column-empty">{hint}</p>
                  )}
                </section>
              )
            })}
          </div>
        )}
      </div>
      <footer className="repo-task-overview-footer">
        <span>
          <GitBranch size={12} aria-hidden /> {status.branch ?? 'Detached HEAD'}
        </span>
        <span>
          {visible.length} of {tasks.length}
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
