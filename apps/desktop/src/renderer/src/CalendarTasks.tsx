import { useState } from 'react'
import { Check, List, Plus, RefreshCw } from '@inlark/ui/icons'
import { blankTask, type WorkspaceTask } from './tasks/model'
import { useWorkspaceTasks } from './tasks/useWorkspaceTasks'
import { useRepositoryPreference, stringPreference } from './repositories/useRepositoryPreference'

export function CalendarTasks({
  date,
  tasks,
  disabled,
  openTask,
}: {
  date: string
  tasks: WorkspaceTask[]
  disabled: boolean
  openTask?: (id: string) => void
}) {
  const workspace = useWorkspaceTasks()
  const [adding, setAdding] = useState(false)
  const [title, setTitle] = useRepositoryPreference(
    'workspace-tasks',
    'calendar-quick-draft',
    '',
    stringPreference,
  )
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  async function run(action: () => Promise<unknown>, message: string) {
    setError('')
    setNotice('')
    try {
      await action()
      setNotice(message)
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update this task. Try again.')
      return false
    }
  }
  return (
    <section className="cal-tasks" aria-label="Tasks due on selected day">
      <header>
        <h3>
          <List size={13} aria-hidden />
          Tasks<span>{tasks.length}</span>
        </h3>
        <button
          type="button"
          className="cal-button cal-icon"
          aria-label="Add a task on this day"
          aria-expanded={adding}
          disabled={disabled}
          onClick={() => {
            setAdding(!adding)
            setError('')
          }}
        >
          <Plus size={14} aria-hidden />
        </button>
      </header>
      {adding && (
        <form
          className="cal-task-create"
          onSubmit={(event) => {
            event.preventDefault()
            void run(async () => {
              await workspace.controller.add([{ ...blankTask(), title, due: date }])
              setTitle('')
              setAdding(false)
            }, 'Task added.')
          }}
        >
          <label className="sr-only" htmlFor="calendar-new-task">
            Task title
          </label>
          <input
            id="calendar-new-task"
            autoFocus
            required
            maxLength={160}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="What needs doing?"
            disabled={disabled || workspace.working.includes('create')}
          />
          <div>
            <button type="button" className="cal-button" onClick={() => setAdding(false)}>
              Cancel
            </button>
            <button
              type="submit"
              className="cal-button cal-add"
              disabled={!title.trim() || disabled || workspace.working.includes('create')}
            >
              Add task
            </button>
          </div>
        </form>
      )}
      {workspace.tasks === undefined ? (
        <p className="cal-task-empty" role="status">
          {workspace.error ? 'Tasks could not be loaded.' : 'Loading tasks…'}
        </p>
      ) : !tasks.length && !adding ? (
        <p className="cal-task-empty">No tasks due this day.</p>
      ) : (
        <ul>
          {tasks.map((task) => {
            const busy =
              disabled || workspace.working.includes(task.id) || task.handoff?.state === 'running'
            return (
              <li className="cal-task" key={task.id}>
                <div>
                  <button
                    type="button"
                    className="tasks-check"
                    aria-label={`Complete ${task.title}`}
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () => workspace.controller.complete(task.id),
                        task.repeat === 'none'
                          ? 'Task completed.'
                          : 'Task completed. Its next occurrence is scheduled.',
                      )
                    }
                  >
                    <Check size={11} aria-hidden />
                  </button>
                  {openTask ? (
                    <button
                      type="button"
                      className="cal-task-title"
                      onClick={() => openTask(task.id)}
                    >
                      {task.title}
                    </button>
                  ) : (
                    <strong className="cal-task-title">{task.title}</strong>
                  )}
                  {task.repeat !== 'none' && <RefreshCw size={11} aria-label="Repeating task" />}
                </div>
                <label>
                  <span className="sr-only">Reschedule {task.title}</span>
                  <input
                    type="date"
                    value={task.due}
                    disabled={busy}
                    onChange={(event) =>
                      void run(
                        () =>
                          workspace.controller.save(task.id, task.version, {
                            ...task,
                            due: event.target.value,
                          }),
                        'Task due date updated.',
                      )
                    }
                  />
                </label>
              </li>
            )
          })}
        </ul>
      )}
      {notice && (
        <p className="cal-task-notice" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="cal-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
