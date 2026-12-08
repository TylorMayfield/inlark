import { useAssistantName } from '../CodexControls'
import { useRef, useState } from 'react'
import { Modal } from '@inlark/ui'
import { Calendar, Check, List, RefreshCw, Sparkles } from '@inlark/ui/icons'
import { dateKey } from '../calendar'
import { eventsOverlap } from '../calendar-tasks'
import { useLocalCalendar } from '../use-local-calendar'
import { repeats, type TaskDraft } from '../tasks/model'
import { useWorkspaceTasks } from '../tasks/useWorkspaceTasks'
import { applyPlan, type PlanItem, type PlanResult, type PlanningRequest } from './model'
import '../tasks/tasks.css'
import './planning.css'

export function PlanningDialog({
  request,
  close,
  viewCalendar,
}: {
  request: PlanningRequest
  close: () => void
  viewCalendar?: (date: string) => void
}) {
  const assistant = useAssistantName()
  const { controller, tasks } = useWorkspaceTasks()
  const { calendar, events } = useLocalCalendar()
  const [prompt, setPrompt] = useState(request.prompt ?? '')
  const [items, setItems] = useState<PlanItem[]>([])
  const [chosen, setChosen] = useState(new Set<string>())
  const [result, setResult] = useState<PlanResult>()
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const [error, setError] = useState('')
  const isSaved = (item: PlanItem) =>
    item.kind === 'task'
      ? !!tasks?.some(({ id }) => id === item.id)
      : events.some(({ id }) => id === item.id)
  const partiallySaved = items.some(isSaved)
  function patch(id: string, update: (item: PlanItem) => PlanItem) {
    setItems((items) => items.map((item) => (item.id === id ? update(item) : item)))
    setError('')
  }
  async function generate() {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      const next = await controller.proposePlan(prompt, request)
      setItems(next)
      setChosen(new Set(next.map(({ id }) => id)))
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : typeof cause === 'string'
            ? cause
            : `Could not reach ${assistant}. Check its connection in Settings.`,
      )
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  async function accept() {
    if (lock.current || !chosen.size) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      setResult(
        await applyPlan(
          items.filter(({ id }) => chosen.has(id)),
          controller,
          calendar,
        ),
      )
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not add this plan. Try again.')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return (
    <Modal
      open
      className="workspace-planner-dialog"
      title={result ? 'Added to your workspace' : `Create with ${assistant}`}
      description={
        result
          ? 'Your plan is saved and ready.'
          : 'Turn a request into tasks, calendar events, or a little of both.'
      }
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
    >
      {result ? (
        <div className="plan-success">
          <Check size={25} aria-hidden />
          <p>
            {result.taskIds.length > 0 &&
              `${result.taskIds.length} ${result.taskIds.length === 1 ? 'task' : 'tasks'} added to Tasks`}
            {result.taskIds.length > 0 && result.eventIds.length > 0 && ' · '}
            {result.eventIds.length > 0 &&
              `${result.eventIds.length} ${result.eventIds.length === 1 ? 'event' : 'events'} added to Calendar`}
          </p>
          <div>
            {!!result.eventIds.length && viewCalendar && (
              <button
                type="button"
                className="tasks-secondary"
                onClick={() => {
                  const event = items.find(
                    (item) => item.kind === 'event' && result.eventIds.includes(item.id),
                  )
                  close()
                  viewCalendar(event?.kind === 'event' ? event.event.date : dateKey())
                }}
              >
                View Calendar
              </button>
            )}
            <button type="button" className="tasks-primary" onClick={close}>
              Done
            </button>
          </div>
        </div>
      ) : (
        <div className="tasks-generator">
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void generate()
            }}
          >
            <label className="sr-only" htmlFor="workspace-plan-request">
              What would you like to plan?
            </label>
            <textarea
              id="workspace-plan-request"
              autoFocus
              rows={3}
              maxLength={2500}
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              disabled={busy || partiallySaved}
              placeholder="Add a task to review the release on Friday, and block 30 minutes at 10am to work on it…"
            />
            {request.task && (
              <p className="plan-task-context">
                <List size={12} aria-hidden />
                Scheduling: {request.task.title}
              </p>
            )}
            <div className="tasks-generator-actions">
              <span>Calendar events are added to inlark. You choose what to keep.</span>
              <button
                type="submit"
                className="tasks-primary"
                disabled={busy || partiallySaved || !prompt.trim()}
              >
                {busy ? (
                  <RefreshCw size={14} className="tasks-spinning" aria-hidden />
                ) : (
                  <Sparkles size={14} aria-hidden />
                )}
                {busy ? 'Working…' : items.length ? 'Generate again' : 'Make a plan'}
              </button>
            </div>
          </form>
          {!!items.length && (
            <div className="tasks-proposals" aria-label="Proposed tasks and calendar events">
              {items.map((item, index) => {
                const saved = isSaved(item)
                const disabled = busy || saved
                const title = item.kind === 'task' ? item.task.title : item.event.title
                const label = `${item.kind === 'task' ? 'Task' : 'Event'} ${index + 1}`
                const conflicts =
                  item.kind === 'event' &&
                  !item.event.allDay &&
                  [
                    ...(request.events ?? []),
                    ...events,
                    ...items.flatMap((other) =>
                      other.kind === 'event' && other.id !== item.id && chosen.has(other.id)
                        ? [other.event]
                        : [],
                    ),
                  ].some((event) => event.id !== item.id && eventsOverlap(event, item.event))
                return (
                  <div key={item.id} className="tasks-proposal">
                    <div className="plan-item-kind">
                      {item.kind === 'task' ? (
                        <List size={12} aria-hidden />
                      ) : (
                        <Calendar size={12} aria-hidden />
                      )}
                      {item.kind === 'task' ? 'Task' : 'Calendar event'}
                      {saved && (
                        <span>
                          <Check size={11} aria-hidden />
                          Added
                        </span>
                      )}
                    </div>
                    <div className="tasks-proposal-title">
                      <input
                        type="checkbox"
                        aria-label={`Include ${title}`}
                        checked={chosen.has(item.id)}
                        disabled={disabled}
                        onChange={() =>
                          setChosen((before) => {
                            const next = new Set(before)
                            if (next.has(item.id)) next.delete(item.id)
                            else next.add(item.id)
                            return next
                          })
                        }
                      />
                      <input
                        aria-label={`${label} title`}
                        value={title}
                        maxLength={item.kind === 'task' ? 160 : 120}
                        disabled={disabled}
                        onChange={(event) =>
                          patch(item.id, (item) =>
                            item.kind === 'task'
                              ? { ...item, task: { ...item.task, title: event.target.value } }
                              : { ...item, event: { ...item.event, title: event.target.value } },
                          )
                        }
                      />
                    </div>
                    {item.kind === 'task' ? (
                      <>
                        <div className="tasks-proposal-schedule">
                          <input
                            aria-label={`${label} due date`}
                            type="date"
                            value={item.task.due}
                            disabled={disabled}
                            onChange={(event) =>
                              patch(item.id, (current) =>
                                current.kind === 'task'
                                  ? {
                                      ...current,
                                      task: { ...current.task, due: event.target.value },
                                    }
                                  : current,
                              )
                            }
                          />
                          <select
                            aria-label={`${label} repeat`}
                            value={item.task.repeat}
                            disabled={disabled}
                            onChange={(event) =>
                              patch(item.id, (current) =>
                                current.kind === 'task'
                                  ? {
                                      ...current,
                                      task: {
                                        ...current.task,
                                        repeat: event.target.value as TaskDraft['repeat'],
                                        due:
                                          current.task.due ||
                                          (event.target.value !== 'none'
                                            ? request.date || dateKey()
                                            : ''),
                                      },
                                    }
                                  : current,
                              )
                            }
                          >
                            {repeats.map(({ id, label }) => (
                              <option key={id} value={id}>
                                {label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <p>{item.task.notes}</p>
                      </>
                    ) : (
                      <div className="plan-event-fields">
                        <label className="plan-all-day">
                          <input
                            aria-label={`${label} all day`}
                            type="checkbox"
                            checked={item.event.allDay}
                            disabled={disabled}
                            onChange={(event) =>
                              patch(item.id, (current) =>
                                current.kind === 'event'
                                  ? {
                                      ...current,
                                      event: { ...current.event, allDay: event.target.checked },
                                    }
                                  : current,
                              )
                            }
                          />
                          All day
                        </label>
                        <div>
                          {(
                            [
                              'date',
                              'endDate',
                              ...(!item.event.allDay ? ['start', 'end'] : []),
                            ] as const
                          ).map((field) => {
                            const labels: Record<string, string> = {
                              date: 'Start date',
                              endDate: 'End date',
                              start: 'Start time',
                              end: 'End time',
                            }
                            return (
                              <label key={field}>
                                <span>{labels[field]}</span>
                                <input
                                  aria-label={`${label} ${labels[field].toLowerCase()}`}
                                  type={field === 'date' || field === 'endDate' ? 'date' : 'time'}
                                  value={item.event[field as 'date']}
                                  disabled={disabled}
                                  onChange={(event) =>
                                    patch(item.id, (current) =>
                                      current.kind === 'event'
                                        ? {
                                            ...current,
                                            event: {
                                              ...current.event,
                                              [field]: event.target.value,
                                            },
                                          }
                                        : current,
                                    )
                                  }
                                />
                              </label>
                            )
                          })}
                        </div>
                        {item.event.location && <p>{item.event.location}</p>}
                        {item.event.notes && <p>{item.event.notes}</p>}
                        {conflicts && (
                          <p className="plan-conflict" role="status">
                            This time overlaps another event. You can adjust it before adding.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
          {error && (
            <p className="tasks-error" role="alert">
              {error}
            </p>
          )}
          {!!items.length && (
            <div className="tasks-generator-footer">
              <button type="button" className="tasks-quiet" onClick={close} disabled={busy}>
                Cancel
              </button>
              <button
                type="button"
                className="tasks-primary"
                disabled={busy || !chosen.size}
                onClick={() => void accept()}
              >
                {busy
                  ? 'Adding…'
                  : partiallySaved
                    ? 'Add remaining items'
                    : `Add ${chosen.size} ${chosen.size === 1 ? 'item' : 'items'}`}
              </button>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
