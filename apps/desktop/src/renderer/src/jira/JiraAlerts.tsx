import { Button, IconButton, Switch } from '@inlark/ui'
import { Eye, X } from '@inlark/ui/icons'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useEffectEvent, useState } from 'react'
import type { JiraNews } from './contracts'
import { addNews, jiraError } from './model'
import { useJira } from './runtime'

const shownAtOnce = 3
const showFor = 12_000

/** News about watched tickets, on every screen. The native side looks for it. */
export function JiraAlerts({ showing, openJira }: { showing: boolean; openJira: () => void }) {
  const { services, client, selected, refresh, alertsOn, openWatched } = useJira()
  // Only listens to what other screens found, because asking opens the system credential store.
  const { data: account } = useQuery(
    { queryKey: ['account'], queryFn: services.status, enabled: false, gcTime: Infinity },
    client,
  )
  const [news, setNews] = useState<JiraNews[]>([])
  const [held, setHeld] = useState(false)
  const [focused, setFocused] = useState(() => document.hasFocus())

  const receive = useEffectEvent((found: JiraNews[]) => {
    for (const { key } of found) {
      void client.invalidateQueries({ queryKey: ['ticket', key] })
      void client.invalidateQueries({ queryKey: ['comments', key] })
    }
    void client.invalidateQueries({ queryKey: ['tickets'] })
    setNews((before) => addNews(before, found))
  })
  useEffect(() => {
    let listening = true
    services
      .listenForNews((found) => {
        if (listening) receive(found)
      })
      // Alerts are an extra, and a system without them needs no message on every start.
      .catch(() => {})
    return () => {
      listening = false
    }
  }, [services])

  const connected = account && `${account.site} ${account.id}`
  useEffect(() => {
    if (connected === undefined) return
    services
      .setAlerts(!!connected && alertsOn, refresh.every)
      .catch((cause: unknown) =>
        setNews((before) =>
          addNews(before, [{ key: '', title: 'Jira alerts', text: jiraError(cause).message }]),
        ),
      )
  }, [services, connected, alertsOn, refresh.every])

  useEffect(() => {
    const look = () => setFocused(document.hasFocus())
    window.addEventListener('focus', look)
    window.addEventListener('blur', look)
    return () => {
      window.removeEventListener('focus', look)
      window.removeEventListener('blur', look)
    }
  }, [])
  // Whoever has the ticket in front of them needs no alert about it.
  const open = showing && focused ? selected : ''
  if (open && news.some(({ key }) => key === open)) setNews(news.filter(({ key }) => key !== open))
  if (news.length && (account === null || !alertsOn)) setNews([])
  // Alerts wait for someone who is elsewhere, and then stay long enough to be read.
  useEffect(() => {
    if (!news.length || !focused || held) return
    const timer = setTimeout(() => setNews([]), showFor)
    return () => clearTimeout(timer)
  }, [news, focused, held])

  const dismiss = (key: string) => {
    // The pointer or focus was on what now disappears.
    setHeld(false)
    setNews((before) => before.filter((item) => item.key !== key))
  }
  const hidden = news.length - shownAtOnce
  return (
    <div
      role="status"
      aria-label="Jira alerts"
      className="fixed right-4 bottom-12 z-40 grid grid-cols-[minmax(0,1fr)] w-[min(360px,calc(100vw-32px))] gap-2"
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      {news.slice(0, shownAtOnce).map((item) => (
        <div
          key={item.key}
          className="flex items-start rounded-lg border border-border-strong bg-raised shadow-popup"
        >
          <button
            type="button"
            className="min-w-0 flex-1 rounded-lg px-3.5 py-2.5 text-left hover:bg-hover focus-visible:outline-2"
            title={item.key ? `Open ${item.key}` : 'Open Jira'}
            onClick={() => {
              openJira()
              if (item.key) void openWatched(item.key)
              dismiss(item.key)
            }}
          >
            <span className="flex items-center gap-1.5 text-[11px] text-muted">
              <Eye size={13} className="shrink-0" aria-hidden />
              {item.key && <span className="shrink-0 tabular-nums">{item.key}</span>}
              <span className="truncate">{item.title}</span>
            </span>
            <span className="mt-1 line-clamp-3 text-xs leading-relaxed [overflow-wrap:anywhere] text-strong">
              {item.text}
            </span>
          </button>
          <IconButton
            label={`Dismiss ${item.key || 'alert'}`}
            className="m-1.5"
            onClick={() => dismiss(item.key)}
          >
            <X size={13} aria-hidden />
          </IconButton>
        </div>
      ))}
      {hidden > 0 && (
        <button
          type="button"
          className="justify-self-end rounded-md border border-border-strong bg-raised px-2.5 py-1 text-[11px] text-secondary shadow-popup hover:bg-hover focus-visible:outline-2"
          onClick={() => {
            openJira()
            void openWatched('')
            setHeld(false)
            setNews([])
          }}
        >
          {hidden} more in Watching
        </button>
      )}
    </div>
  )
}

/** The switch in Settings, and a way to see whether the system lets alerts through. */
export function JiraAlertSettings() {
  const { alertsOn, setAlertsOn, refresh, services } = useJira()
  const [tested, setTested] = useState('')
  return (
    <div className="grid gap-3 border-t border-border px-5 py-4">
      <div className="flex items-center justify-between gap-6">
        <div className="min-w-0">
          <p className="text-xs font-medium text-strong">Alerts for watched tickets</p>
          <p className="mt-0.5 text-[11px] text-muted">
            {refresh.every
              ? 'When someone else changes or comments on one, whatever tab you’re on. Checked as often as tickets refresh.'
              : 'Paused, because tickets only refresh when you do it yourself.'}
          </p>
        </div>
        <Switch
          aria-label="Alerts for watched tickets"
          checked={alertsOn}
          onCheckedChange={setAlertsOn}
        />
      </div>
      {alertsOn && (
        <div className="flex items-center gap-3">
          <Button
            size="small"
            className="shrink-0"
            onClick={() => {
              setTested('')
              void services.testAlert().then(
                () =>
                  setTested(
                    'Sent. If nothing appeared, check notifications in your system settings.',
                  ),
                (cause: unknown) => setTested(jiraError(cause).message),
              )
            }}
          >
            Send a test alert
          </Button>
          <p role="status" className="min-w-0 text-[11px] text-muted">
            {tested}
          </p>
        </div>
      )}
    </div>
  )
}
