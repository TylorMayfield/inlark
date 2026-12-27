import { invoke } from '@tauri-apps/api/core'
import { friendlyError } from '@inlark/core'
import { useAssistantName } from '../CodexControls'
import { useRef, useState } from 'react'
import { Modal, Notice } from '@inlark/ui'
import { Check, RefreshCw, Sparkles } from '@inlark/ui/icons'
import { dateKey, eventsOverlap, type CalendarEvent } from '../calendar'
import { useLocalCalendar } from '../use-local-calendar'
import { applyPlan, parsePlan, planningPrompt, type PlanningRequest } from './model'
import './planning.css'

const fields = [
  { name: 'date', label: 'Start date', type: 'date' },
  { name: 'endDate', label: 'End date', type: 'date' },
  { name: 'start', label: 'Start time', type: 'time' },
  { name: 'end', label: 'End time', type: 'time' },
] as const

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
  const { calendar, events } = useLocalCalendar()
  const [prompt, setPrompt] = useState(request.prompt ?? '')
  const [items, setItems] = useState<CalendarEvent[]>([])
  const [chosen, setChosen] = useState(new Set<string>())
  const [added, setAdded] = useState<CalendarEvent[]>()
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const [error, setError] = useState('')
  function patch(id: string, change: Partial<CalendarEvent>) {
    setItems((items) => items.map((item) => (item.id === id ? { ...item, ...change } : item)))
    setError('')
  }
  async function generate() {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      const next = parsePlan(
        await invoke<string>('codex_run', {
          prompt: planningPrompt(prompt, request),
          emailContext: null,
          mailboxContext: null,
        }),
      )
      setItems(next)
      setChosen(new Set(next.map(({ id }) => id)))
    } catch (cause) {
      setError(
        friendlyError(cause, `Could not reach ${assistant}. Check its connection in Settings.`),
      )
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  function accept() {
    setError('')
    try {
      setAdded(
        applyPlan(
          items.filter(({ id }) => chosen.has(id)),
          calendar,
        ),
      )
    } catch (cause) {
      setError(friendlyError(cause, 'Could not add this plan. Try again.'))
    }
  }
  return (
    <Modal
      open
      className="workspace-planner-dialog"
      title={added ? 'Added to Calendar' : `Create with ${assistant}`}
      description={added ? 'Your plan is saved and ready.' : 'Turn a request into calendar events.'}
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
    >
      {added ? (
        <div className="plan-success">
          <Check size={25} aria-hidden />
          <p>
            {added.length} {added.length === 1 ? 'event' : 'events'} added to Calendar
          </p>
          <div>
            {viewCalendar && (
              <button
                type="button"
                className="plan-button"
                onClick={() => {
                  close()
                  viewCalendar(added[0]?.date ?? dateKey())
                }}
              >
                View Calendar
              </button>
            )}
            <button type="button" className="plan-button plan-primary" onClick={close}>
              Done
            </button>
          </div>
        </div>
      ) : (
        <div className="plan-generator">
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
              disabled={busy}
              placeholder="Lunch with Sam on Friday at noon, and block 30 minutes at 10am to prepare…"
            />
            <div className="plan-generator-actions">
              <span>Calendar events are added to inlark. You choose what to keep.</span>
              <button
                type="submit"
                className="plan-button plan-primary"
                disabled={busy || !prompt.trim()}
              >
                {busy ? (
                  <RefreshCw size={14} className="plan-spinning" aria-hidden />
                ) : (
                  <Sparkles size={14} aria-hidden />
                )}
                {busy ? 'Working…' : items.length ? 'Generate again' : 'Make a plan'}
              </button>
            </div>
          </form>
          {!!items.length && (
            <div className="plan-proposals" aria-label="Proposed calendar events">
              {items.map((item, index) => {
                const label = `Event ${index + 1}`
                const conflicts =
                  !item.allDay &&
                  [
                    ...(request.events ?? []),
                    ...events,
                    ...items.filter(({ id }) => chosen.has(id)),
                  ].some((event) => event.id !== item.id && eventsOverlap(event, item))
                return (
                  <div key={item.id} className="plan-proposal">
                    <div className="plan-proposal-title">
                      <input
                        type="checkbox"
                        aria-label={`Include ${item.title}`}
                        checked={chosen.has(item.id)}
                        disabled={busy}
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
                        value={item.title}
                        maxLength={120}
                        disabled={busy}
                        onChange={(event) => patch(item.id, { title: event.target.value })}
                      />
                    </div>
                    <div className="plan-event-fields">
                      <label className="plan-all-day">
                        <input
                          aria-label={`${label} all day`}
                          type="checkbox"
                          checked={item.allDay}
                          disabled={busy}
                          onChange={(event) => patch(item.id, { allDay: event.target.checked })}
                        />
                        All day
                      </label>
                      <div>
                        {fields
                          .filter(({ type }) => type === 'date' || !item.allDay)
                          .map((field) => (
                            <label key={field.name}>
                              <span>{field.label}</span>
                              <input
                                aria-label={`${label} ${field.label.toLowerCase()}`}
                                type={field.type}
                                value={item[field.name]}
                                disabled={busy}
                                onChange={(event) =>
                                  patch(item.id, { [field.name]: event.target.value })
                                }
                              />
                            </label>
                          ))}
                      </div>
                      {item.location && <p>{item.location}</p>}
                      {item.notes && <p>{item.notes}</p>}
                      {conflicts && (
                        <p className="plan-conflict" role="status">
                          This time overlaps another event. You can adjust it before adding.
                        </p>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
          {error && <Notice className="mt-4 flex-none">{error}</Notice>}
          {!!items.length && (
            <div className="plan-generator-footer">
              <button
                type="button"
                className="plan-button plan-quiet"
                onClick={close}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                type="button"
                className="plan-button plan-primary"
                disabled={busy || !chosen.size}
                onClick={accept}
              >
                Add {chosen.size} {chosen.size === 1 ? 'event' : 'events'}
              </button>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
