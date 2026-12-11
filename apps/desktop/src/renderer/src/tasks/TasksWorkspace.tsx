import { useAssistantName } from '../CodexControls'
import { RevenueCatSwitch, useRevenueCatSharing } from './RevenueCatSwitch'
import { useEffect, useRef, useState } from 'react'
import { Dropdown, IconButton, MenuItem, Modal } from '@inlark/ui'
import {
  ArrowUpRight,
  Calendar,
  Check,
  ChevronRight,
  List,
  MoreHorizontal,
  PenLine,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from '@inlark/ui/icons'
import type { Project } from '../Projects'
import { TaskText } from '../repositories/TaskText'
import { useRepositoryPreference } from '../repositories/useRepositoryPreference'
import type { WorkspaceTasksController, TaskSnapshot } from './controller'
import { TaskEditor } from './TaskEditor'
import { useWorkspacePlanner } from '../planning/runtime'
import { useLocalCalendar } from '../use-local-calendar'
import { taskCalendarRequest, type CalendarRequest } from '../calendar-tasks'
import {
  codeSections,
  dateValue,
  localDate,
  nextDue,
  repeats,
  taskFilters,
  visibleTasks,
  type TaskCodeLink,
  type TaskFilter,
  type WorkspaceTask,
} from './model'
import './tasks.css'

export type TaskCodeTarget = TaskCodeLink & { taskId?: string }
const runLabel = (task: WorkspaceTask, assistant: string) => {
  // Repository handoffs always run the Codex CLI.
  const name = task.handoff?.kind === 'repository' ? 'Codex' : assistant
  return task.handoff
    ? {
        queued: `Ready for ${name}`,
        running: `${name} is working`,
        completed: 'Ready to review',
        failed: 'Needs attention',
        interrupted: 'Interrupted',
      }[task.handoff.state]
    : ''
}
function dueLabel(due: string, today: string) {
  if (!due) return 'No due date'
  if (due === today) return 'Today'
  const date = dateValue(due)
  return date
    ? new Intl.DateTimeFormat(undefined, {
        month: 'short',
        day: 'numeric',
        ...(due.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {}),
      }).format(date)
    : due
}

export function TasksWorkspace({
  controller,
  tasks,
  working,
  error,
  projects,
  accountId,
  filter,
  setFilter,
  openCode,
  openCalendar,
  openRequest,
}: TaskSnapshot & {
  controller: WorkspaceTasksController
  projects: Project[]
  accountId: string
  filter: TaskFilter
  setFilter: (filter: TaskFilter) => void
  openCode: (target: TaskCodeTarget) => string | void
  openCalendar: (request?: CalendarRequest) => void
  openRequest?: { id: string; sequence: number }
}) {
  const assistant = useAssistantName()
  const revenueCat = useRevenueCatSharing()
  const [selectedId, setSelectedId] = useRepositoryPreference(
    'workspace-tasks',
    'selected',
    '',
    (value): value is string => typeof value === 'string',
  )
  const [editor, setEditor] = useRepositoryPreference<string | null>(
    'workspace-tasks',
    'editor',
    null,
    (value): value is string | null => value === null || typeof value === 'string',
  )
  const [query, setQuery] = useState('')
  const planner = useWorkspacePlanner()
  const { events: calendarEvents } = useLocalCalendar()
  const [deleting, setDeleting] = useState<WorkspaceTask>()
  const [notice, setNotice] = useState('')
  const [linkError, setLinkError] = useState('')
  function followCode(target: TaskCodeTarget) {
    setLinkError(openCode(target) || '')
  }
  const search = useRef<HTMLInputElement>(null)
  const newButton = useRef<HTMLButtonElement>(null)
  const rows = useRef(new Map<string, HTMLButtonElement>())
  const selected = tasks?.find((task) => task.id === selectedId)
  const scheduled = calendarEvents.filter((event) => event.taskId === selectedId)
  useEffect(() => {
    if (openRequest) {
      setSelectedId(openRequest.id)
      setEditor(null)
      setQuery('')
    }
  }, [openRequest?.sequence, openRequest?.id, setSelectedId, setEditor])
  const editing = tasks?.find((task) => task.id === editor)
  const hasDetail = !!selected || editor === 'new' || !!editing
  const today = localDate()
  const visible = visibleTasks(tasks ?? [], filter, query)
  const grouped = new Map<string, WorkspaceTask[]>()
  for (const task of visible) {
    const group =
      filter === 'completed'
        ? 'Completed'
        : !task.due
          ? 'Anytime'
          : task.due < today
            ? 'Overdue'
            : task.due === today
              ? 'Today'
              : 'Upcoming'
    grouped.set(group, [...(grouped.get(group) ?? []), task])
  }
  async function run(action: () => Promise<unknown>) {
    setNotice('')
    try {
      await action()
      return true
    } catch {
      return false
    }
  }
  function closeDetail() {
    const previous = selectedId
    setEditor(null)
    setSelectedId('')
    requestAnimationFrame(() =>
      (rows.current.get(previous) ?? newButton.current)?.focus({ preventScroll: true }),
    )
  }
  function newTask() {
    setEditor('new')
    setSelectedId('')
    setNotice('')
  }
  function openTask(id: string) {
    setSelectedId(id)
    setEditor(null)
    setNotice('')
  }
  async function complete(task: WorkspaceTask) {
    const ok = await run(() =>
      task.completedAt ? controller.reopen(task.id) : controller.complete(task.id),
    )
    if (ok)
      setNotice(
        task.completedAt
          ? 'Task reopened.'
          : task.repeat !== 'none'
            ? `Task completed. Next occurrence: ${dueLabel(nextDue(task, today), today)}.`
            : 'Task completed.',
      )
  }
  const busy = working.includes('create') || working.includes('load')
  return (
    <section
      className={`tasks-workspace${hasDetail ? ' has-detail' : ''}`}
      aria-label="Tasks workspace"
      onKeyDown={(event) => {
        if (
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          (event.target instanceof Element &&
            event.target.closest(
              'input, textarea, select, [contenteditable], [role="dialog"], [role="menu"]',
            ))
        )
          return
        if (
          !event.metaKey &&
          !event.ctrlKey &&
          !event.altKey &&
          !event.shiftKey &&
          event.key === '/'
        ) {
          event.preventDefault()
          search.current?.focus()
        }
        if (
          !event.metaKey &&
          !event.ctrlKey &&
          !event.altKey &&
          !event.shiftKey &&
          event.key.toLowerCase() === 'n'
        ) {
          event.preventDefault()
          newTask()
        }
        if (event.key === 'Escape' && !editor) {
          event.preventDefault()
          closeDetail()
        }
      }}
    >
      <header className="tasks-heading">
        <div className="notch-tab">
          <span className="tasks-eyebrow">Your workspace</span>
          <h1>
            Tasks <span>{(tasks ?? []).filter((task) => !task.completedAt).length}</span>
          </h1>
        </div>
        <div className="tasks-heading-actions">
          <button
            type="button"
            className="tasks-secondary"
            onClick={() => planner?.open()}
            disabled={busy || !planner}
          >
            <Sparkles size={14} aria-hidden />
            Create with {assistant}
          </button>
          <button
            ref={newButton}
            type="button"
            className="tasks-primary"
            onClick={newTask}
            disabled={busy}
          >
            <Plus size={15} aria-hidden />
            New task
          </button>
        </div>
      </header>
      {(error || linkError) && (
        <div className="tasks-banner tasks-error" role="alert">
          {error || linkError}
          <button
            type="button"
            disabled={working.includes('load')}
            onClick={() => void run(controller.load)}
          >
            Refresh tasks
          </button>
        </div>
      )}
      {notice && (
        <div className="tasks-banner" role="status">
          <Check size={13} aria-hidden />
          {notice}
          <button type="button" aria-label="Dismiss task notice" onClick={() => setNotice('')}>
            <X size={13} aria-hidden />
          </button>
        </div>
      )}
      <div className="tasks-body">
        <div className="tasks-list-pane">
          <div className="tasks-list-toolbar">
            <h2>
              {taskFilters.find(({ id }) => id === filter)?.label}
              <span>{visible.length}</span>
            </h2>
            <label className="input-group tasks-search">
              <Search size={14} aria-hidden />
              <input
                ref={search}
                aria-label="Search workspace tasks"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search tasks…"
                maxLength={200}
              />
              <kbd>/</kbd>
            </label>
          </div>
          <div className="tasks-list" aria-label="Task list" aria-busy={!tasks}>
            {!tasks ? (
              <div className="tasks-skeleton" role="status" aria-label="Loading tasks">
                {[1, 2, 3, 4].map((key) => (
                  <div key={key}>
                    <i />
                    <span />
                  </div>
                ))}
              </div>
            ) : !visible.length ? (
              <div className="tasks-empty">
                <div className="tasks-empty-icon">
                  {filter === 'completed' ? (
                    <Check size={25} aria-hidden />
                  ) : (
                    <List size={25} strokeWidth={1.4} aria-hidden />
                  )}
                </div>
                <h3>
                  {query
                    ? 'No matching tasks'
                    : filter === 'codex'
                      ? `Nothing with ${assistant} yet`
                      : filter === 'repeating'
                        ? 'Make room for a routine'
                        : filter === 'completed'
                          ? 'A clean slate'
                          : 'A little space to think'}
                </h3>
                <p>
                  {query
                    ? 'Try another search or clear your filters.'
                    : filter === 'codex'
                      ? 'Hand off a task and follow its progress here.'
                      : filter === 'repeating'
                        ? 'Add a repeat schedule to any task.'
                        : filter === 'completed'
                          ? 'The tasks you finish will appear here.'
                          : 'Capture a thought. Give it a next step.'}
                </p>
                {query ? (
                  <button type="button" className="tasks-secondary" onClick={() => setQuery('')}>
                    Clear search
                  </button>
                ) : filter === 'all' ? (
                  <button type="button" className="tasks-secondary" onClick={newTask}>
                    <Plus size={14} aria-hidden />
                    Add your first task
                  </button>
                ) : (
                  <button
                    type="button"
                    className="tasks-secondary"
                    onClick={() => setFilter('all')}
                  >
                    View all tasks
                  </button>
                )}
              </div>
            ) : (
              [...grouped].map(([group, items]) => (
                <div key={group} className="tasks-group">
                  <h3 data-overdue={group === 'Overdue'}>
                    {group}
                    <span>{items.length}</span>
                  </h3>
                  {items.map((task) => {
                    const taskBusy = working.includes(task.id) || task.handoff?.state === 'running'
                    return (
                      <div
                        className="tasks-row"
                        key={task.id}
                        data-selected={selectedId === task.id && !editor}
                        data-completed={!!task.completedAt}
                      >
                        <button
                          type="button"
                          className="tasks-check"
                          aria-label={`${task.completedAt ? 'Reopen' : 'Complete'} ${task.title}`}
                          aria-pressed={!!task.completedAt}
                          disabled={taskBusy}
                          title={
                            task.handoff?.state === 'running'
                              ? `${task.handoff.kind === 'repository' ? 'Codex' : assistant} is working on this task`
                              : undefined
                          }
                          onClick={() => void complete(task)}
                        >
                          {task.completedAt && <Check size={12} aria-hidden />}
                        </button>
                        <button
                          type="button"
                          className="tasks-row-main"
                          ref={(element) => {
                            if (element) rows.current.set(task.id, element)
                            else rows.current.delete(task.id)
                          }}
                          aria-current={selectedId === task.id && !editor ? 'true' : undefined}
                          onClick={() => openTask(task.id)}
                        >
                          <span className="tasks-row-title">{task.title}</span>
                          <span className="tasks-row-meta">
                            {task.code && (
                              <span className="tasks-repo-chip">
                                <Terminal size={11} aria-hidden />
                                {task.code.label.split('/').at(-1)}
                              </span>
                            )}
                            {task.handoff && (
                              <span data-state={task.handoff.state} className="tasks-run-state">
                                {task.handoff.state === 'running' && <i />}
                                {runLabel(task, assistant)}
                              </span>
                            )}
                            {task.repeat !== 'none' && (
                              <span title={repeats.find(({ id }) => id === task.repeat)?.label}>
                                <RefreshCw size={11} aria-label="Repeating task" />
                              </span>
                            )}
                          </span>
                        </button>
                        {task.due && (
                          <time
                            className="tasks-row-date"
                            dateTime={task.due}
                            data-overdue={!task.completedAt && task.due < today}
                          >
                            {dueLabel(task.due, today)}
                          </time>
                        )}
                        <ChevronRight size={12} className="tasks-row-chevron" aria-hidden />
                      </div>
                    )
                  })}
                </div>
              ))
            )}
          </div>
          <footer className="tasks-list-footer">
            <span>
              {filter === 'completed'
                ? 'Good things, done.'
                : `${(tasks ?? []).filter((task) => !task.completedAt && task.due === today).length} due today`}
            </span>
            <span>
              <kbd>N</kbd> new task <kbd>/</kbd> search
            </span>
          </footer>
        </div>
        {hasDetail && (
          <aside className="tasks-detail" aria-label={editor ? 'Task editor' : 'Task details'}>
            {editor === 'new' || editing ? (
              <TaskEditor
                key={editor}
                task={editing}
                projects={projects}
                accountId={accountId}
                busy={busy || (!!editing && working.includes(editing.id))}
                close={() => {
                  if (editing) setEditor(null)
                  else closeDetail()
                }}
                save={async (draft, version) => {
                  if (editing) {
                    const ok = await run(() =>
                      controller.save(editing.id, version ?? editing.version, draft),
                    )
                    if (ok) {
                      setEditor(null)
                      setSelectedId(editing.id)
                      setNotice('Task updated.')
                    }
                    return ok
                  }
                  try {
                    const saved = await controller.add([draft])
                    setEditor(null)
                    setSelectedId(saved[0]!.id)
                    setFilter('all')
                    setNotice('Task created.')
                    return true
                  } catch {
                    return false
                  }
                }}
              />
            ) : (
              selected && (
                <>
                  <div className="tasks-detail-toolbar">
                    <button
                      type="button"
                      className="tasks-complete-action"
                      disabled={
                        working.includes(selected.id) || selected.handoff?.state === 'running'
                      }
                      data-completed={!!selected.completedAt}
                      onClick={() => void complete(selected)}
                    >
                      <Check size={13} aria-hidden />
                      {selected.completedAt ? 'Completed' : 'Mark complete'}
                    </button>
                    <div>
                      <Dropdown
                        trigger={
                          <button
                            type="button"
                            className="tasks-icon-button"
                            aria-label="Task actions"
                          >
                            <MoreHorizontal size={17} aria-hidden />
                          </button>
                        }
                      >
                        <MenuItem
                          disabled={
                            working.includes(selected.id) || selected.handoff?.state === 'running'
                          }
                          onClick={() => setEditor(selected.id)}
                        >
                          <PenLine size={14} aria-hidden />
                          Edit task
                        </MenuItem>
                        <MenuItem
                          disabled={
                            working.includes(selected.id) || selected.handoff?.state === 'running'
                          }
                          onClick={() => setDeleting(selected)}
                        >
                          <Trash2 size={14} aria-hidden />
                          Delete task
                        </MenuItem>
                      </Dropdown>
                      <IconButton label="Close task details" onClick={closeDetail}>
                        <X size={16} aria-hidden />
                      </IconButton>
                    </div>
                  </div>
                  <div className="tasks-detail-content">
                    <div className="tasks-detail-title">
                      <span className="tasks-eyebrow">
                        {selected.completedAt ? 'Completed task' : 'Task'}
                      </span>
                      <h2>{selected.title}</h2>
                    </div>
                    <dl className="tasks-detail-properties">
                      <div>
                        <dt>
                          <Calendar size={13} aria-hidden />
                          Due date
                        </dt>
                        <dd
                          data-overdue={
                            !selected.completedAt && !!selected.due && selected.due < today
                          }
                        >
                          <button
                            type="button"
                            className="tasks-code-link"
                            aria-label={`View ${selected.title} in Calendar`}
                            onClick={() => openCalendar(taskCalendarRequest(selected, false))}
                          >
                            {dueLabel(selected.due, today)}
                            <ArrowUpRight size={12} aria-hidden />
                          </button>
                        </dd>
                      </div>
                      <div>
                        <dt>
                          <RefreshCw size={13} aria-hidden />
                          Repeat
                        </dt>
                        <dd>{repeats.find(({ id }) => id === selected.repeat)?.label}</dd>
                      </div>
                      {selected.code && (
                        <div>
                          <dt>
                            <Terminal size={13} aria-hidden />
                            Code
                          </dt>
                          <dd>
                            <button
                              className="tasks-code-link"
                              type="button"
                              onClick={() => followCode(selected.code!)}
                            >
                              {selected.code.label.split('/').at(-1)}
                              <ArrowUpRight size={12} aria-hidden />
                            </button>
                            <small>
                              {codeSections.find(({ id }) => id === selected.code?.section)?.label}
                            </small>
                          </dd>
                        </div>
                      )}
                    </dl>
                    <div className="tasks-calendar-actions">
                      {!selected.completedAt && (
                        <button
                          type="button"
                          className="tasks-secondary"
                          onClick={() => openCalendar(taskCalendarRequest(selected, true))}
                        >
                          <Calendar size={13} aria-hidden />
                          Schedule time
                        </button>
                      )}
                      {!selected.completedAt && planner && (
                        <button
                          type="button"
                          className="tasks-quiet"
                          onClick={() =>
                            planner.open({
                              date: selected.due || today,
                              task: selected,
                              events: calendarEvents,
                              prompt: `Schedule 30 minutes to work on “${selected.title}”${selected.due ? ` on ${selected.due}` : ''}.`,
                            })
                          }
                        >
                          <Sparkles size={13} aria-hidden />
                          Plan with {assistant}
                        </button>
                      )}
                      {!!scheduled.length && (
                        <ul aria-label="Scheduled task time">
                          {scheduled.map((event) => (
                            <li key={event.id}>
                              <button
                                type="button"
                                className="tasks-code-link"
                                onClick={() =>
                                  openCalendar({ date: event.date, sequence: Date.now() })
                                }
                              >
                                <Calendar size={12} aria-hidden />
                                {dueLabel(event.date, today)}
                                {!event.allDay && ` · ${event.start}–${event.end}`}
                                <ArrowUpRight size={12} aria-hidden />
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    {selected.notes ? (
                      <div className="tasks-notes">
                        <TaskText text={selected.notes} highlightCode />
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="tasks-add-notes"
                        disabled={
                          !!selected.completedAt ||
                          working.includes(selected.id) ||
                          selected.handoff?.state === 'running'
                        }
                        onClick={() => setEditor(selected.id)}
                      >
                        <PenLine size={13} aria-hidden />
                        Add notes or a code snippet…
                      </button>
                    )}
                    {selected.handoff && (
                      <section
                        className="tasks-handoff"
                        aria-label="Task progress"
                        data-state={selected.handoff.state}
                      >
                        <header>
                          <Terminal size={15} aria-hidden />
                          <strong>{runLabel(selected, assistant)}</strong>
                          {selected.handoff.state === 'running' && (
                            <RefreshCw size={13} className="tasks-spinning" aria-hidden />
                          )}
                        </header>
                        {selected.handoff.kind === 'repository' && selected.code ? (
                          <>
                            <p>
                              {selected.handoff.state === 'completed'
                                ? 'The run finished. Review the result and changes, then mark this task complete.'
                                : selected.handoff.state === 'running'
                                  ? 'Codex is working in your local repository. You can keep using inlark.'
                                  : 'Open the run in Code to see its output and continue the conversation.'}
                            </p>
                            <button
                              type="button"
                              className="tasks-code-link"
                              onClick={() =>
                                followCode({
                                  ...selected.code!,
                                  section: 'tasks',
                                  taskId: selected.handoff?.taskId,
                                })
                              }
                            >
                              Open Codex run
                              <ArrowUpRight size={12} aria-hidden />
                            </button>
                          </>
                        ) : selected.handoff.result ? (
                          <TaskText text={selected.handoff.result} highlightCode />
                        ) : (
                          <p>
                            {selected.handoff.state === 'running'
                              ? `${assistant} is preparing a response…`
                              : selected.handoff.state === 'interrupted'
                                ? 'The response was interrupted when inlark closed. You can try again.'
                                : `${assistant} could not finish this task. Check its connection and try again.`}
                          </p>
                        )}
                      </section>
                    )}
                  </div>
                  {!selected.completedAt && (
                    <footer className="tasks-detail-footer">
                      {!selected.code && revenueCat.connected && (
                        <RevenueCatSwitch
                          assistant={assistant}
                          checked={revenueCat.includes(selected.id)}
                          disabled={
                            working.includes(selected.id) || selected.handoff?.state === 'running'
                          }
                          onChange={(include) => revenueCat.set(selected.id, include)}
                        />
                      )}
                      <button
                        type="button"
                        className="tasks-secondary"
                        disabled={
                          working.includes(selected.id) || selected.handoff?.state === 'running'
                        }
                        onClick={() => setEditor(selected.id)}
                      >
                        <PenLine size={13} aria-hidden />
                        Edit
                      </button>
                      {selected.handoff?.kind === 'answer' &&
                        selected.handoff.state === 'completed' && (
                          <button
                            type="button"
                            className="tasks-secondary"
                            disabled={working.includes(selected.id)}
                            onClick={() =>
                              void run(() =>
                                controller.handoff(selected.id, {
                                  includeRevenueCat: revenueCat.includes(selected.id),
                                }),
                              )
                            }
                          >
                            <RefreshCw size={13} aria-hidden />
                            Run again
                          </button>
                        )}
                      {selected.handoff?.state === 'completed' ? (
                        <button
                          className="tasks-primary"
                          type="button"
                          disabled={working.includes(selected.id)}
                          onClick={() => void complete(selected)}
                        >
                          <Check size={14} aria-hidden />
                          Mark complete
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="tasks-primary"
                          disabled={
                            working.includes(selected.id) || selected.handoff?.state === 'running'
                          }
                          onClick={() =>
                            void run(() =>
                              controller.handoff(selected.id, {
                                includeRevenueCat: revenueCat.includes(selected.id),
                              }),
                            )
                          }
                        >
                          <Sparkles size={14} aria-hidden />
                          {working.includes(selected.id) || selected.handoff?.state === 'running'
                            ? `${selected.code ? 'Codex' : assistant} is working…`
                            : selected.handoff
                              ? `Retry with ${selected.code ? 'Codex' : assistant}`
                              : selected.code
                                ? 'Hand off to Codex'
                                : `Ask ${assistant}`}
                        </button>
                      )}
                      {!selected.code && !selected.handoff && (
                        <p>Link a repository for Codex to edit files and run checks.</p>
                      )}
                    </footer>
                  )}
                </>
              )
            )}
          </aside>
        )}
      </div>
      {deleting && (
        <Modal
          open
          title="Delete this task?"
          description={
            deleting.repeat !== 'none' && !deleting.completedAt
              ? 'This also stops future occurrences. Completed tasks stay in your history.'
              : 'This task will be permanently removed.'
          }
          onOpenChange={(open) => {
            if (!open && !working.includes(deleting.id)) setDeleting(undefined)
          }}
        >
          <p className="text-sm text-strong break-words">{deleting.title}</p>
          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              className="tasks-secondary"
              onClick={() => setDeleting(undefined)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="tasks-primary"
              disabled={working.includes(deleting.id)}
              onClick={() =>
                void run(async () => {
                  await controller.remove(deleting.id)
                  setDeleting(undefined)
                  closeDetail()
                  setNotice('Task deleted.')
                })
              }
            >
              Delete task
            </button>
          </div>
        </Modal>
      )}
    </section>
  )
}
