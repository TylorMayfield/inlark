import {
  Dropdown,
  IconButton,
  MenuCheckboxItem,
  MenuRadioGroup,
  MenuRadioItem,
  Select,
  Switch,
} from '@inlark/ui'
import { ChevronDown, RefreshCw } from '@inlark/ui/icons'
import { useEffect, useState, type ReactNode } from 'react'
import { refreshChoices, updatedLabel } from './model'
import { useJira } from './runtime'

/** When the list was last updated, how often that happens, and a way to do it now. */
export function JiraRefresh({
  updatedAt,
  fetching,
  children,
}: {
  updatedAt: number
  fetching: boolean
  /** More actions for the same list, placed first. */
  children?: ReactNode
}) {
  const { refresh, setRefresh, refreshNow, returned, alertsOn, setAlertsOn } = useJira()
  const [, tick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => tick((count) => count + 1), 20_000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (!refresh.onReturn) return
    const back = () => {
      if (document.visibilityState === 'visible') returned()
    }
    window.addEventListener('focus', back)
    document.addEventListener('visibilitychange', back)
    return () => {
      window.removeEventListener('focus', back)
      document.removeEventListener('visibilitychange', back)
    }
  }, [refresh.onReturn, returned])
  return (
    <div className="jira-refresh">
      {children}
      <Dropdown
        trigger={
          <button
            type="button"
            className="jira-updated"
            title="Last updated. Choose when tickets refresh"
          >
            {updatedAt ? (
              <span>
                <span className="jira-updated-word">Updated </span>
                {updatedLabel(updatedAt, Date.now()).replace('Updated ', '')}
              </span>
            ) : (
              'Not updated yet'
            )}
            <ChevronDown size={11} aria-hidden />
          </button>
        }
      >
        <div className="px-2.5 py-1.75 text-[11px] text-muted">Refresh tickets</div>
        <MenuRadioGroup
          value={String(refresh.every)}
          onValueChange={(every: string) => setRefresh({ ...refresh, every: Number(every) })}
        >
          {refreshChoices.map(({ every, label }) => (
            <MenuRadioItem key={every} value={String(every)}>
              {label}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
        <div className="my-1 border-t border-border" />
        <MenuCheckboxItem
          checked={refresh.onReturn}
          onCheckedChange={(onReturn) => setRefresh({ ...refresh, onReturn })}
        >
          Also when I come back
        </MenuCheckboxItem>
        {refresh.every > 0 && (
          <MenuCheckboxItem checked={alertsOn} onCheckedChange={setAlertsOn}>
            Alerts for watched tickets
          </MenuCheckboxItem>
        )}
      </Dropdown>
      <IconButton label={fetching ? 'Refreshing…' : 'Refresh (R)'} onClick={refreshNow}>
        <RefreshCw
          size={15}
          className={fetching ? 'motion-safe:animate-spin' : undefined}
          aria-hidden
        />
      </IconButton>
    </div>
  )
}

export function JiraRefreshSettings() {
  const { refresh, setRefresh } = useJira()
  return (
    <div className="grid gap-4 border-t border-border px-5 py-4">
      <div className="flex items-center justify-between gap-6">
        <div className="min-w-0">
          <p className="text-xs font-medium text-strong">Refresh tickets</p>
          <p className="mt-0.5 text-[11px] text-muted">
            While the Jira tab is open. Refreshing yourself always works.
          </p>
        </div>
        <Select
          aria-label="Refresh tickets"
          className="w-auto min-w-44 shrink-0"
          value={String(refresh.every)}
          options={refreshChoices.map(({ every, label }) => ({ value: String(every), label }))}
          onValueChange={(every) => setRefresh({ ...refresh, every: Number(every) })}
        />
      </div>
      <div className="flex items-center justify-between gap-6">
        <div className="min-w-0">
          <p className="text-xs font-medium text-strong">Refresh when I come back</p>
          <p className="mt-0.5 text-[11px] text-muted">
            When you return to inlark, the Jira tab, or a ticket.
          </p>
        </div>
        <Switch
          aria-label="Refresh when I come back"
          checked={refresh.onReturn}
          onCheckedChange={(onReturn) => setRefresh({ ...refresh, onReturn })}
        />
      </div>
    </div>
  )
}
