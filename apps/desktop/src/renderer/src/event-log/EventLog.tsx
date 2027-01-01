import { Button, Modal, Notice, Select, Switch } from '@inlark/ui'
import { AlertCircle, Check, Info, LoaderCircle, RefreshCw } from '@inlark/ui/icons'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { areas, labelOf, type Area } from './catalog'
import type { EventLogServices, LogEvent, RunningCommand } from './contracts'
import { eventLogServices } from './invoke'
import { byDay, clock, duration, filtered, merge, report, stateLabel } from './model'
import './event-log.css'

const everySecond = 1000
const page = 200
/** Quick commands would only flicker. */
const slow = 1000
/** Scrolled further than this, the list holds still so lines don't move while being read. */
const atTop = 80

const areaOptions = [
  { value: 'all' as const, label: 'Everything' },
  ...Object.entries(areas).map(([value, label]) => ({ value: value as Area, label })),
]

function useLog(services: EventLogServices) {
  const [events, setEvents] = useState<LogEvent[]>()
  const [running, setRunning] = useState<RunningCommand[]>([])
  const [problem, setProblem] = useState(false)
  const rev = useRef(0)
  const looking = useRef(false)
  const look = useCallback(async () => {
    if (looking.current) return
    looking.current = true
    try {
      const changes = await services.changes(rev.current)
      if (changes) {
        // Nothing new keeps the same list, so an idle log doesn't redraw.
        const first = rev.current === 0
        rev.current = changes.rev
        setEvents((known = []) =>
          first || changes.events.length || known.some((event) => event.id < changes.oldest)
            ? merge(known, changes)
            : known,
        )
      }
      setProblem(!changes)
    } catch {
      setProblem(true)
    }
    const now = Date.now()
    setRunning((before) => {
      const next = services.running().filter((entry) => now - entry.since > slow)
      return before.length || next.length ? next : before
    })
    looking.current = false
  }, [services])
  useEffect(() => {
    void look()
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void look()
    }, everySecond)
    return () => clearInterval(timer)
  }, [look])
  return { events, running, problem, look }
}

/** Whether the settings page around the log is scrolled down. */
function useScrolled() {
  const root = useRef<HTMLDivElement>(null)
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    const scroller = root.current?.closest('.native-settings-content')
    if (!scroller) return
    const look = () => setScrolled(scroller.scrollTop > atTop)
    look()
    scroller.addEventListener('scroll', look, { passive: true })
    return () => scroller.removeEventListener('scroll', look)
  }, [])
  const toTop = () => root.current?.closest('.native-settings-content')?.scrollTo({ top: 0 })
  return { root, scrolled, toTop }
}

const icons = { done: Check, failed: AlertCircle, retrying: RefreshCw, noted: Info }

function Line({ event, account }: { event: LogEvent; account?: string }) {
  const Icon = icons[event.state]
  return (
    <li className="event-log-line" data-state={event.state}>
      <time dateTime={new Date(event.at).toISOString()}>{clock(event.at)}</time>
      <span className="event-log-state" role="img" aria-label={stateLabel(event)}>
        <Icon size={14} strokeWidth={1.8} aria-hidden />
      </span>
      <div>
        <p>
          {labelOf(event.what)}
          {event.detail && <span> {event.detail}</span>}
        </p>
        {event.reason && <p className="event-log-reason">{event.reason}</p>}
        {event.cause && <p className="event-log-cause">{event.cause}</p>}
        {(account || event.times > 1) && (
          <p className="event-log-cause">
            {[account, event.times > 1 && `${event.times} times since ${clock(event.since)}`]
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}
      </div>
      {event.ms !== undefined && <span className="event-log-took">{duration(event.ms)}</span>}
    </li>
  )
}

export function EventLog({
  accounts = [],
  services = eventLogServices,
}: {
  accounts?: readonly { id: string; name: string }[]
  services?: EventLogServices
}) {
  const { events: latest, running, problem, look } = useLog(services)
  const { root, scrolled, toTop } = useScrolled()
  const [area, setArea] = useState<Area | 'all'>('all')
  const [problems, setProblems] = useState(false)
  const [limit, setLimit] = useState(page)
  const [copied, setCopied] = useState<'done' | 'failed'>()
  const [clearing, setClearing] = useState(false)
  const [clearFailed, setClearFailed] = useState(false)
  const problemsLabel = useId()

  const held = useRef(latest)
  if (!scrolled || !held.current) held.current = latest
  const events = held.current
  const shown = useMemo(
    () => events && filtered(events, { area, problems }),
    [events, area, problems],
  )
  const newest = events?.reduce((most, event) => Math.max(most, event.id), 0) ?? 0
  const fresh =
    latest && latest !== events
      ? filtered(latest, { area, problems }).filter((event) => event.id > newest).length
      : 0
  const days = useMemo(() => byDay(shown?.slice(0, limit) ?? [], Date.now()), [shown, limit])

  const names = useMemo(
    () =>
      new Map(
        accounts.length > 1
          ? accounts.map(({ id, name }) => [id.split('-').at(-1)!.slice(0, 6), name])
          : [],
      ),
    [accounts],
  )
  const waiting = problems
    ? []
    : running.filter(
        ({ what }) =>
          area === 'all' || filtered([{ what } as LogEvent], { area, problems: false }).length,
      )

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(undefined), 2500)
    return () => clearTimeout(timer)
  }, [copied])

  async function copy() {
    try {
      await navigator.clipboard.writeText(report(shown ?? [], latest ?? [], Date.now()))
      setCopied('done')
    } catch {
      setCopied('failed')
    }
  }

  async function clear() {
    setClearing(false)
    try {
      await services.clear()
      setClearFailed(false)
      toTop()
      await look()
    } catch {
      setClearFailed(true)
    }
  }

  return (
    <div ref={root} className="event-log">
      <div className="event-log-tools">
        <Select
          aria-label="Show activity from"
          className="native-settings-select"
          value={area}
          options={areaOptions}
          onValueChange={(next) => {
            setArea(next)
            setLimit(page)
          }}
        />
        <div className="event-log-problems">
          <Switch
            aria-labelledby={problemsLabel}
            checked={problems}
            onCheckedChange={(next) => {
              setProblems(next)
              setLimit(page)
            }}
          />
          <span id={problemsLabel}>Problems only</span>
        </div>
        <Button size="small" disabled={!shown?.length} onClick={() => void copy()}>
          {copied === 'done' ? 'Copied' : 'Copy report'}
        </Button>
        <Button
          size="small"
          variant="ghost"
          disabled={!latest?.length}
          onClick={() => setClearing(true)}
        >
          Clear
        </Button>
        <span role="status" className="sr-only">
          {copied === 'done' ? 'Report copied.' : ''}
        </span>
      </div>
      {copied === 'failed' && <Notice>{'Couldn’t copy the report. Try again.'}</Notice>}
      {clearFailed && <Notice>{'Couldn’t clear the log. Try again.'}</Notice>}
      {problem && <Notice>{'The activity log can’t be read right now.'}</Notice>}
      {scrolled && fresh > 0 && (
        <div className="event-log-fresh">
          <Button size="small" onClick={toTop}>
            {fresh === 1 ? '1 new event' : `${fresh} new events`}
          </Button>
        </div>
      )}
      {waiting.length > 0 && (
        <section aria-label="Happening now">
          <h3>Now</h3>
          <ol className="native-settings-list">
            {waiting.map(({ id, what, since }) => (
              <li key={id} className="event-log-line" data-state="running">
                <time dateTime={new Date(since).toISOString()}>{clock(since)}</time>
                <span className="event-log-state" role="img" aria-label="Running">
                  <LoaderCircle
                    size={14}
                    strokeWidth={1.8}
                    className="motion-safe:animate-spin"
                    aria-hidden
                  />
                </span>
                <div>
                  <p>{labelOf(what)}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}
      {days.map(({ day, label, events: lines }) => (
        <section key={day} aria-label={label}>
          <h3>{label}</h3>
          <ol className="native-settings-list">
            {lines.map((event) => (
              <Line
                key={event.id}
                event={event}
                account={event.account && names.get(event.account)}
              />
            ))}
          </ol>
        </section>
      ))}
      {shown && shown.length > limit && (
        <Button className="justify-self-center" onClick={() => setLimit(limit + page)}>
          Show older
        </Button>
      )}
      {shown?.length === 0 && waiting.length === 0 && !problem && (
        <p className="event-log-empty">
          {problems ? 'No problems. Everything worked.' : 'Nothing has happened here yet.'}
        </p>
      )}
      <p className="native-settings-footnote">
        Kept on this device for up to 7 days. Email text, subjects, addresses and keys are never
        written down.
      </p>
      <Modal
        open={clearing}
        onOpenChange={setClearing}
        title="Clear the activity log?"
        description="This removes everything listed here. Your mail, tickets and notes aren’t affected."
      >
        <div className="flex justify-end gap-2">
          <Button onClick={() => setClearing(false)}>Cancel</Button>
          <Button variant="danger" onClick={() => void clear()}>
            Clear
          </Button>
        </div>
      </Modal>
    </div>
  )
}
