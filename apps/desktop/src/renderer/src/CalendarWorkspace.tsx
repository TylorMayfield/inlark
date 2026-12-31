import { friendlyError } from '@inlark/core'
import { useBeforeRestart } from './before-restart'
import { useAssistantName } from './CodexControls'
import { useInboxStyle } from './native-mail/settings/inbox-style'
import { CalendarSubscriptions, type useCalendarSubscriptions } from './CalendarSubscriptions'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Calendar, ChevronLeft, ChevronRight, Sparkles, Video, X } from '@inlark/ui/icons'
import { ContextMenuTarget, Notice } from '@inlark/ui'
import { copyContextText, openContextLink } from './ContextMenus'
import {
  dateKey,
  eventsOn,
  localDate,
  maxEvents,
  periodDays,
  shiftPeriod,
  validateEvent,
  type CalendarEvent,
  type CalendarRequest,
} from './calendar'
import './calendar.css'
import { callIsOn, eventCall, locationLabel, type Call } from './calendar-call'
import { calendarConnectionStatus } from './calendar-connection'
import { useLocalCalendar } from './use-local-calendar'
import { useWorkspacePlanner } from './planning/runtime'

const month = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' })
const dayLabel = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  year: 'numeric',
})
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' })
const shortDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const formatTime = (time: string) => {
  const [hour, minute] = time.split(':').map(Number)
  return clock.format(new Date(2000, 0, 1, hour, minute))
}
function eventTime(event: CalendarEvent) {
  if (event.allDay)
    return event.date === event.endDate
      ? 'All day'
      : `${shortDay.format(localDate(event.date))} – ${shortDay.format(localDate(event.endDate))} · All day`
  if (event.date === event.endDate) return `${formatTime(event.start)} – ${formatTime(event.end)}`
  return `${shortDay.format(localDate(event.date))}, ${formatTime(event.start)} – ${shortDay.format(localDate(event.endDate))}, ${formatTime(event.end)}`
}

export function CalendarWorkspace({
  close,
  sync,
  googleAccount,
  embedded = false,
  active = true,
  request,
}: {
  close: () => void
  sync: ReturnType<typeof useCalendarSubscriptions>
  googleAccount?: string
  embedded?: boolean
  active?: boolean
  request?: CalendarRequest
}) {
  const assistant = useAssistantName()
  const notched = useInboxStyle() === 'notched'
  const [showSubscriptions, setShowSubscriptions] = useState(false)
  const [googleSetup, setGoogleSetup] = useState(false)
  const [setupRequest, setSetupRequest] = useState(0)
  const connection = calendarConnectionStatus(sync)
  const [externalId, setExternalId] = useState('')
  const [today, setToday] = useState(dateKey)
  const [now, setNow] = useState(() => new Date())
  const [joinError, setJoinError] = useState('')
  const [selected, select] = useState(today)
  const [mode, setMode] = useState<'month' | 'week'>('month')
  const { calendar, ...store } = useLocalCalendar()
  const planner = useWorkspacePlanner()
  const [editor, setEditor] = useState<CalendarEvent>()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const editingRef = useRef(false)
  const editingRaw = useRef<string | null>(null)
  const handledRequest = useRef<number | undefined>(undefined)
  const heading = useRef<HTMLHeadingElement>(null)
  const editTitle = useRef<HTMLInputElement>(null)
  const agenda = useRef<HTMLElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const refreshDay = () => {
      setToday(dateKey())
      setNow(new Date())
    }
    const timer = window.setInterval(refreshDay, 60000)
    return () => {
      window.clearInterval(timer)
    }
  }, [])
  const editing = !!editor
  useBeforeRestart(() => !editor || 'Save or close the calendar event first.')
  useEffect(() => {
    if (editingRef.current && store.raw !== editingRaw.current) {
      setConflict(true)
      setError(
        'Calendar changed while you were editing. Close this editor to load the latest events.',
      )
    }
  }, [store.raw])
  useEffect(() => {
    if (!active || !request || handledRequest.current === request.sequence) return
    if (editing) {
      setError('Save or close the current event editor to go to the requested day.')
      return
    }
    handledRequest.current = request.sequence
    chooseDay(request.date)
  }, [active, request?.sequence, editing])
  useEffect(() => {
    if (active) heading.current?.focus()
  }, [active])
  useEffect(() => {
    if (active && editing) editTitle.current?.focus()
  }, [active, editing])

  const days = periodDays(selected, mode)
  const events = [...store.events.map((event) => ({ ...event, source: '' })), ...sync.events]
  const eventLists = days.map((day) => eventsOn(events, day))
  const selectedEvents = eventsOn(events, selected)
  const external = selectedEvents.find((event) => event.id === externalId && event.source)
  function chooseDay(day: string) {
    setExternalId('')
    setJoinError('')
    select(day)
  }
  const first = days[0]
  const last = days[days.length - 1]
  const period =
    mode === 'month'
      ? month.format(localDate(selected))
      : `${shortDay.format(localDate(first))} – ${shortDay.format(localDate(last))}, ${localDate(last).getFullYear()}`

  function begin(event?: CalendarEvent) {
    setShowSubscriptions(false)
    setExternalId('')
    editingRef.current = true
    editingRaw.current = store.raw
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setError('')
    setConfirmDelete(false)
    setEditor(
      event ?? {
        id: '',
        title: '',
        date: selected,
        endDate: selected,
        allDay: false,
        start: '09:00',
        end: '10:00',
        location: '',
        notes: '',
      },
    )
  }

  function join(call: Call) {
    setJoinError('')
    openContextLink(call.url).catch(() =>
      setJoinError('Could not open this call. Right-click the event to copy its link.'),
    )
  }

  function endEditing() {
    editingRef.current = false
    if (conflict) {
      calendar.refresh()
      setConflict(false)
      setStatus('Showing the latest saved events.')
    }
    setEditor(undefined)
    setConfirmDelete(false)
    setError('')
    requestAnimationFrame(() =>
      (opener.current?.isConnected ? opener.current : agenda.current)?.focus(),
    )
  }

  function save(next: CalendarEvent[], label: string) {
    if (store.blocked || conflict) return false
    try {
      calendar.save(next, editingRef.current ? editingRaw.current : store.raw)
      setStatus(label)
      endEditing()
      return true
    } catch (cause) {
      setError(
        friendlyError(cause, 'Could not save to this device. Your saved events were not changed.'),
      )
      return false
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editor) return
    const value = {
      ...editor,
      title: editor.title.trim(),
      location: editor.location.trim(),
      notes: editor.notes.trim(),
    }
    const validation = validateEvent(value)
    if (validation) return setError(validation)
    const next = store.events.filter((item) => item.id !== editor.id)
    if (next.length >= maxEvents)
      return setError('This calendar is full. Remove an event before adding one.')
    next.push({ ...value, id: editor.id || crypto.randomUUID() })
    if (save(next, editor.id ? 'Event updated.' : 'Event added.')) select(value.date)
  }

  function change(patch: Partial<CalendarEvent>) {
    setEditor((item) => (item ? { ...item, ...patch } : item))
    setError('')
  }

  const Root = embedded ? 'section' : 'main'
  return (
    <Root
      className={`inlark-calendar${embedded ? ' inlark-calendar-embedded' : ''}${embedded && notched ? ' inbox-notched' : ''}`}
      aria-label="Calendar"
    >
      <header className="cal-top">
        <button
          type="button"
          className="cal-button cal-back"
          onClick={close}
          disabled={editing}
          title={editing ? 'Save or close the event editor first' : undefined}
        >
          <ChevronLeft size={16} aria-hidden /> Back
        </button>
        <h1 ref={heading} tabIndex={-1} className="notch-tab">
          <Calendar size={18} aria-hidden /> Calendar
        </h1>
        <div className="cal-top-actions">
          <button
            type="button"
            className="cal-button"
            disabled={editing || !planner}
            onClick={() => planner?.open({ date: selected, events })}
          >
            <Sparkles size={13} aria-hidden />
            Create with {assistant}
          </button>
          <button
            type="button"
            className="cal-button cal-local"
            aria-expanded={showSubscriptions}
            disabled={editing || sync.busy}
            onClick={() => {
              setExternalId('')
              setGoogleSetup(false)
              setShowSubscriptions(!showSubscriptions)
            }}
          >
            Calendars{sync.feeds.length ? ' · ' + sync.feeds.length : ''}
          </button>
        </div>
      </header>
      <div className={`cal-sync-bar cal-sync-${connection.tone}`}>
        <div className="cal-sync-copy" role="status">
          <span className="cal-sync-dot" aria-hidden />
          <div>
            <strong>{connection.title}</strong>
            <p>{connection.detail}</p>
          </div>
        </div>
        <button
          className="cal-button"
          disabled={editing || sync.busy}
          onClick={() => {
            setExternalId('')
            setGoogleSetup(sync.ready && !sync.feeds.length && !sync.problem)
            setSetupRequest((value) => value + 1)
            setShowSubscriptions(true)
          }}
        >
          {sync.ready && !sync.feeds.length && !sync.problem
            ? 'Connect Google Calendar'
            : 'Manage calendars'}
        </button>
      </div>
      <div className="cal-content">
        <section className="cal-sheet" aria-label="Calendar dates">
          <div className="cal-toolbar">
            <div className="cal-period">
              <h2 aria-live="polite">{period}</h2>
              <div className="cal-nav">
                <button
                  className="cal-button cal-icon"
                  aria-label={`Previous ${mode}`}
                  onClick={() => chooseDay(shiftPeriod(selected, -1, mode))}
                >
                  <ChevronLeft size={15} aria-hidden />
                </button>
                <button
                  className="cal-button cal-icon"
                  aria-label={`Next ${mode}`}
                  onClick={() => chooseDay(shiftPeriod(selected, 1, mode))}
                >
                  <ChevronRight size={15} aria-hidden />
                </button>
                <button
                  className="cal-button"
                  onClick={() => {
                    const now = dateKey()
                    setToday(now)
                    chooseDay(now)
                  }}
                >
                  Today
                </button>
              </div>
            </div>
            <div className="cal-view" aria-label="Calendar view" role="group">
              <button
                className="cal-button"
                aria-pressed={mode === 'month'}
                onClick={() => setMode('month')}
              >
                Month
              </button>
              <button
                className="cal-button"
                aria-pressed={mode === 'week'}
                onClick={() => setMode('week')}
              >
                Week
              </button>
            </div>
          </div>
          <div className="cal-weekdays" aria-hidden>
            {days.slice(0, 7).map((day) => (
              <span key={day}>{weekday.format(localDate(day))}</span>
            ))}
          </div>
          <div className={`cal-grid cal-${mode}`}>
            {days.map((day, index) => {
              const list = eventLists[index]
              const visible = mode === 'week' ? 5 : 2
              return (
                <ContextMenuTarget
                  key={day}
                  label="Calendar day actions"
                  items={[
                    { label: 'Open day', onSelect: () => chooseDay(day) },
                    {
                      label: 'New event…',
                      disabled: store.blocked || conflict || editing,
                      onSelect: () => {
                        chooseDay(day)
                        begin({
                          id: '',
                          title: '',
                          date: day,
                          endDate: day,
                          allDay: false,
                          start: '09:00',
                          end: '10:00',
                          location: '',
                          notes: '',
                        })
                      },
                    },
                    {
                      label: 'Copy date',
                      onSelect: () => copyContextText(dayLabel.format(localDate(day))),
                    },
                  ]}
                >
                  <button
                    type="button"
                    key={day}
                    className={`cal-cell ${day.slice(0, 7) !== selected.slice(0, 7) && mode === 'month' ? 'cal-adjacent' : ''}`}
                    aria-label={`${dayLabel.format(localDate(day))}, ${list.length} ${list.length === 1 ? 'event' : 'events'}`}
                    aria-pressed={day === selected}
                    aria-current={day === today ? 'date' : undefined}
                    onClick={() => chooseDay(day)}
                  >
                    <span className="cal-number">{localDate(day).getDate()}</span>
                    <span className="cal-events" aria-hidden>
                      {list.slice(0, visible).map((item) => (
                        <span
                          className={`cal-chip ${item.allDay ? 'cal-all-day' : ''} ${item.source ? 'cal-subscribed-chip' : ''}`}
                          key={item.id}
                        >
                          {!item.allDay && item.date === day && mode === 'week' && (
                            <small>{formatTime(item.start)} </small>
                          )}
                          <span className="cal-chip-title">{item.title}</span>
                        </span>
                      ))}
                      {list.length > visible && (
                        <span className="cal-overflow">+{list.length - visible} more</span>
                      )}
                    </span>
                  </button>
                </ContextMenuTarget>
              )
            })}
          </div>
        </section>
        {showSubscriptions ? (
          <section className="cal-agenda" aria-label="Calendar settings">
            <CalendarSubscriptions
              key={setupRequest}
              sync={sync}
              googleAccount={googleAccount}
              startGoogle={googleSetup}
            />
          </section>
        ) : (
          <section className="cal-agenda" aria-label="Selected day" tabIndex={-1} ref={agenda}>
            <div className="cal-agenda-top">
              <div>
                <p>
                  {weekday.format(localDate(selected))} · {localDate(selected).getFullYear()}
                </p>
                <h2>{shortDay.format(localDate(selected))}</h2>
              </div>
              <button
                className="cal-button cal-add"
                disabled={store.blocked || conflict || editing}
                onClick={() => begin()}
              >
                + Local event
              </button>
            </div>
            <p className="sr-only" role="status">
              {status}
            </p>
            {store.blocked && (
              <Notice className="mx-4 mt-3">
                {'Saved events could not be read. Nothing was overwritten.'}
              </Notice>
            )}
            {conflict && !editing && (
              <Notice className="mx-4 mt-3">{'Reopen Calendar to load its latest events.'}</Notice>
            )}
            {joinError && !editing && <Notice className="mx-4 mt-3">{joinError}</Notice>}
            {!store.blocked && !selectedEvents.length && !editing && (
              <p className="cal-empty">
                {!sync.ready
                  ? 'Checking your calendars…'
                  : sync.feeds.length
                    ? 'No events this day.'
                    : 'No local events this day.'}
              </p>
            )}
            {editing && editor ? (
              <form className="cal-form" onSubmit={submit}>
                <div className="cal-form-top">
                  <h3>{editor.id ? 'Edit local event' : 'New local event'}</h3>
                  <button
                    type="button"
                    className="cal-button cal-icon"
                    aria-label="Close event editor"
                    onClick={endEditing}
                  >
                    <X size={15} aria-hidden />
                  </button>
                </div>
                <p className="cal-sub-help">
                  Saved on this device only. This event won’t be added to Google Calendar.
                </p>
                <label>
                  Title
                  <input
                    ref={editTitle}
                    value={editor.title}
                    onChange={(e) => change({ title: e.target.value })}
                    required
                    maxLength={120}
                  />
                </label>
                <label className="cal-check">
                  <input
                    type="checkbox"
                    checked={editor.allDay}
                    onChange={(e) => change({ allDay: e.target.checked })}
                  />{' '}
                  All day
                </label>
                <div className="cal-fields">
                  <label>
                    Start date
                    <input
                      type="date"
                      required
                      value={editor.date}
                      onChange={(e) =>
                        change({
                          date: e.target.value,
                          endDate:
                            editor.endDate < e.target.value ? e.target.value : editor.endDate,
                        })
                      }
                    />
                  </label>
                  {!editor.allDay && (
                    <label>
                      Start time
                      <input
                        type="time"
                        required
                        value={editor.start}
                        onChange={(e) => change({ start: e.target.value })}
                      />
                    </label>
                  )}
                  <label>
                    End date
                    <input
                      type="date"
                      required
                      min={editor.date}
                      value={editor.endDate}
                      onChange={(e) => change({ endDate: e.target.value })}
                    />
                  </label>
                  {!editor.allDay && (
                    <label>
                      End time
                      <input
                        type="time"
                        required
                        value={editor.end}
                        onChange={(e) => change({ end: e.target.value })}
                      />
                    </label>
                  )}
                </div>
                <label>
                  Location
                  <input
                    value={editor.location}
                    maxLength={180}
                    onChange={(e) => change({ location: e.target.value })}
                  />
                </label>
                <label>
                  Notes
                  <textarea
                    rows={3}
                    value={editor.notes}
                    maxLength={1000}
                    onChange={(e) => change({ notes: e.target.value })}
                  />
                </label>
                {error && <Notice className="mt-2.5">{error}</Notice>}
                {confirmDelete && (
                  <Notice tone="warning" className="mt-2.5">
                    Delete this event from this device?
                  </Notice>
                )}
                <div className="cal-form-actions">
                  {editor.id && (
                    <button
                      type="button"
                      className="cal-button cal-delete"
                      disabled={conflict}
                      onClick={() =>
                        confirmDelete
                          ? save(
                              store.events.filter((item) => item.id !== editor.id),
                              'Event deleted.',
                            )
                          : setConfirmDelete(true)
                      }
                    >
                      {confirmDelete ? 'Confirm delete' : 'Delete'}
                    </button>
                  )}
                  <button type="submit" className="cal-button cal-add" disabled={conflict}>
                    Save event
                  </button>
                </div>
              </form>
            ) : (
              <ul className="cal-agenda-events">
                {selectedEvents.map((item) => {
                  const call = eventCall(item)
                  const joinable = call && item.endDate >= today ? call : undefined
                  return (
                    <ContextMenuTarget
                      key={item.id}
                      label="Calendar event actions"
                      items={[
                        ...(joinable
                          ? [{ label: 'Join call', onSelect: () => join(joinable) }]
                          : []),
                        {
                          label: item.source ? 'View event details' : 'Edit event…',
                          disabled: !item.source && (store.blocked || conflict),
                          onSelect: () => (item.source ? setExternalId(item.id) : begin(item)),
                        },
                        { label: 'Copy event title', onSelect: () => copyContextText(item.title) },
                        ...(item.location
                          ? [
                              {
                                label: 'Copy location',
                                onSelect: () => copyContextText(item.location),
                              },
                            ]
                          : []),
                        ...(call
                          ? [{ label: 'Copy call link', onSelect: () => copyContextText(call.url) }]
                          : []),
                        ...(!item.source
                          ? [
                              {
                                label: 'Delete event…',
                                danger: true,
                                disabled: store.blocked || conflict,
                                onSelect: () => {
                                  begin(item)
                                  setConfirmDelete(true)
                                },
                              },
                            ]
                          : []),
                      ]}
                    >
                      <li>
                        <div className="cal-event-row">
                          <button
                            className="cal-event"
                            disabled={!item.source && (store.blocked || conflict)}
                            aria-expanded={item.source ? externalId === item.id : undefined}
                            onClick={() =>
                              item.source
                                ? setExternalId(externalId === item.id ? '' : item.id)
                                : begin(item)
                            }
                          >
                            <strong>{item.title}</strong>
                            <span>{eventTime(item)}</span>
                            {item.location && <span>{locationLabel(item.location)}</span>}
                            {item.source && (
                              <span className="cal-source">{item.source} · Read-only</span>
                            )}
                          </button>
                          {joinable && (
                            <button
                              type="button"
                              className={`cal-button cal-join${callIsOn(item, now) ? ' cal-join-on' : ''}`}
                              aria-label={`Join ${joinable.provider || 'call'}: ${item.title}`}
                              title={`Join ${joinable.provider || new URL(joinable.url).hostname}`}
                              onClick={() => join(joinable)}
                            >
                              <Video size={13} aria-hidden />
                              Join
                            </button>
                          )}
                        </div>
                        {external?.id === item.id && (
                          <div className="cal-feed-notes">{item.notes || 'No event notes.'}</div>
                        )}
                      </li>
                    </ContextMenuTarget>
                  )
                })}
              </ul>
            )}
          </section>
        )}
      </div>
    </Root>
  )
}
