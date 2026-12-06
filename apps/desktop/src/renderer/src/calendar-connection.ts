type SyncState = {
  available: boolean
  ready: boolean
  busy: boolean
  problem: string
  feeds: { id: string; name: string }[]
  cache: Record<string, { time: number }>
  errors: Record<string, string>
}

export function calendarConnectionStatus(sync: SyncState) {
  if (!sync.available)
    return {
      tone: 'idle',
      title: 'Connect your calendar in the desktop app',
      detail: 'Gmail sign-in connects mail only. Calendar needs its own subscription.',
    }
  if (sync.problem || sync.feeds.some((feed) => sync.errors[feed.id]))
    return {
      tone: 'error',
      title: 'Calendar needs attention',
      detail: 'Open Calendars to review the connection. Saved events are still available.',
    }
  if (!sync.ready || sync.busy)
    return {
      tone: 'syncing',
      title: sync.ready ? 'Refreshing calendars…' : 'Checking calendar connections…',
      detail: 'Saved events stay visible while inlark checks for updates.',
    }
  if (!sync.feeds.length)
    return {
      tone: 'idle',
      title: 'Your Google Calendar isn’t connected yet',
      detail: 'Gmail sign-in connects mail only. Add your calendar to see its events here.',
    }
  const times = sync.feeds.map((feed) => sync.cache[feed.id]?.time)
  if (times.some((time) => !time))
    return {
      tone: 'idle',
      title: 'Waiting for the first calendar sync',
      detail: 'Open Calendars to refresh your subscriptions.',
    }
  return {
    tone: 'success',
    title: `${sync.feeds.length} ${sync.feeds.length === 1 ? 'calendar' : 'calendars'} synced`,
    detail: `Last checked ${new Date(Math.min(...(times as number[]))).toLocaleString()} · Read-only`,
  }
}

export function googleCalendarSettingsUrl(account?: string) {
  const url = new URL('https://calendar.google.com/calendar/r/settings')
  if (account?.trim()) url.searchParams.set('authuser', account.trim())
  return url.href
}
