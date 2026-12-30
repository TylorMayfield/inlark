import { QueryClient, useQuery } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import type {
  JiraAccount,
  JiraPlace,
  JiraServices,
  JiraTicket,
  JiraTicketDetail,
  JiraTicketPage,
  JiraView,
  JiraPerson,
} from './contracts'
import {
  isOldOnReturn,
  jiraError,
  markSeen,
  savedPlaces,
  savedRefresh,
  toggleStar,
  type JiraPlaces,
  type JiraRefresh,
  type JiraSeen,
} from './model'
import {
  changeBundle,
  keepApart,
  movePlaces,
  resolvePlace,
  savedBundles,
  type JiraBundle,
  type JiraBundles,
} from './releases'

type Pages = { pages: JiraTicketPage[]; pageParams: unknown[] }

const stored = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
const store = (key: string, value: string | null) => {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    // Everything here also works without saved preferences.
  }
}

/** Kept until it is sent, so closing the ticket or the app never loses a comment. */
export const commentDraft = {
  read: (site: string, key: string) => stored(`jira-comment:${site}:${key}`) ?? '',
  write(site: string, key: string, text: string) {
    store(`jira-comment:${site}:${key}`, text.trim() ? text : null)
    if (!text.trim()) store(`jira-comment-people:${site}:${key}`, null)
  },
  /** The people picked for its tags, which the text only names. */
  people(site: string, key: string): JiraPerson[] {
    try {
      const saved: unknown = JSON.parse(stored(`jira-comment-people:${site}:${key}`) ?? '[]')
      return Array.isArray(saved) ? (saved as JiraPerson[]) : []
    } catch {
      return []
    }
  },
  writePeople: (site: string, key: string, people: JiraPerson[]) =>
    store(`jira-comment-people:${site}:${key}`, JSON.stringify(people)),
}

const seenKey = (account: JiraAccount) => `jira-seen:${account.site}:${account.id}`
function readSeen(account: JiraAccount): JiraSeen {
  try {
    const saved = JSON.parse(stored(seenKey(account)) ?? 'null') as JiraSeen | null
    if (saved && typeof saved.since === 'number' && saved.tickets) return saved
  } catch {
    // Start over below.
  }
  const fresh = { since: Date.now(), tickets: {} }
  store(seenKey(account), JSON.stringify(fresh))
  return fresh
}

const placesKey = (account: JiraAccount) => `jira-places:${account.site}:${account.id}`
const bundlesKey = (account: JiraAccount) => `jira-releases:${account.site}:${account.id}`

const views: readonly string[] = ['mine', 'watching', 'reported'] satisfies JiraView[]

function useJiraState(services: JiraServices) {
  // Tickets stay in memory only. They are company data, and a fresh copy is one request away.
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            gcTime: 30 * 60_000,
            retry: (count, cause) => count < 1 && jiraError(cause).kind === 'network',
          },
        },
      }),
  )
  const [view, showView] = useState<JiraView>(() => {
    const saved = stored('jira-view')
    return saved && views.includes(saved) ? (saved as JiraView) : 'mine'
  })
  const [selected, select] = useState('')
  const [search, setSearch] = useState('')
  const [openOnly, setOpenOnly] = useState(false)
  // Shared, so a new key added in Settings also closes the form left open in the Jira tab.
  const [reconnecting, setReconnecting] = useState(false)
  const [seen, setSeen] = useState<{ account: string; value: JiraSeen }>()

  const [refresh, showRefresh] = useState(() => savedRefresh(stored('jira-refresh')))
  const setRefresh = useCallback((next: JiraRefresh) => {
    showRefresh(next)
    store('jira-refresh', JSON.stringify(next))
  }, [])
  const [alertsOn, showAlertsOn] = useState(() => stored('jira-alerts') !== 'off')
  const setAlertsOn = useCallback((on: boolean) => {
    showAlertsOn(on)
    store('jira-alerts', on ? null : 'off')
  }, [])
  /** What is on screen now; everything else when it is next opened. */
  const refreshNow = useCallback(
    () =>
      void client.invalidateQueries({
        // Pictures never change, so only those that failed are fetched again.
        predicate: ({ queryKey, state }) =>
          state.status === 'error' || !['image', 'media'].includes(String(queryKey[0])),
      }),
    [client],
  )
  const returned = useCallback(
    () =>
      void client.refetchQueries({
        type: 'active',
        predicate: ({ queryKey, state }) =>
          ['tickets', 'ticket', 'comments', 'branches'].includes(String(queryKey[0])) &&
          state.fetchStatus === 'idle' &&
          isOldOnReturn(state.dataUpdatedAt, Date.now()),
      }),
    [client],
  )

  const [places, setPlaces] = useState<{ account: string; value: JiraPlaces }>()
  const placesFor = useCallback(
    (account: JiraAccount) =>
      places?.account === placesKey(account)
        ? places.value
        : savedPlaces(stored(placesKey(account))),
    [places],
  )
  const changePlaces = useCallback(
    (account: JiraAccount, change: (before: JiraPlaces) => JiraPlaces) => {
      const value = change(placesFor(account))
      setPlaces({ account: placesKey(account), value })
      store(placesKey(account), JSON.stringify(value))
    },
    [placesFor],
  )
  const [bundles, setBundles] = useState<{ account: string; value: JiraBundles }>()
  const bundlesFor = useCallback(
    (account: JiraAccount) =>
      bundles?.account === bundlesKey(account)
        ? bundles.value
        : savedBundles(stored(bundlesKey(account))),
    [bundles],
  )
  const saveBundles = useCallback((account: JiraAccount, value: JiraBundles) => {
    setBundles({ account: bundlesKey(account), value })
    store(bundlesKey(account), JSON.stringify(value))
  }, [])
  /** Combines releases, or separates them again when fewer than two are left. */
  const combine = useCallback(
    (account: JiraAccount, before: string[], next: JiraBundle, offered: string[]) => {
      const value = changeBundle(bundlesFor(account), before, next, offered)
      saveBundles(account, value)
      changePlaces(account, (places) => movePlaces(places, value, before, next.releases))
    },
    [bundlesFor, saveBundles, changePlaces],
  )
  /** Stops suggesting that these are one release. Each list is one entry's names. */
  const separate = useCallback(
    (account: JiraAccount, parts: string[][]) =>
      saveBundles(
        account,
        parts.reduce(
          (value, names, index) => keepApart(value, names, parts.slice(index + 1).flat()),
          bundlesFor(account),
        ),
      ),
    [bundlesFor, saveBundles],
  )
  /** Opens a board, a team or the list of either. Null goes back to the person's own lists. */
  const setPlace = useCallback(
    (account: JiraAccount, open: JiraPlace | null) => {
      changePlaces(account, (before) => ({
        ...before,
        open: open && resolvePlace(bundlesFor(account), open),
      }))
      setSearch('')
      select('')
    },
    [changePlaces, bundlesFor],
  )
  const star = useCallback(
    (account: JiraAccount, place: Required<JiraPlace>) =>
      changePlaces(account, (before) => toggleStar(before, place)),
    [changePlaces],
  )
  const setView = useCallback(
    (account: JiraAccount, next: JiraView) => {
      showView(next)
      setPlace(account, null)
      store('jira-view', next)
    },
    [setPlace],
  )
  /** Opens one of the watched tickets, or just their list. */
  const openWatched = useCallback(
    async (key: string) => {
      const account = await client
        .fetchQuery({ queryKey: ['account'], queryFn: services.status, staleTime: Infinity })
        .catch(() => null)
      // Without an account the Jira tab itself says what to do.
      if (!account) return
      setView(account, 'watching')
      select(key)
    },
    [client, services, setView],
  )
  const seenFor = useCallback(
    (account: JiraAccount) => (seen?.account === seenKey(account) ? seen.value : readSeen(account)),
    [seen],
  )
  const see = useCallback((account: JiraAccount, ticket: JiraTicket) => {
    const key = seenKey(account)
    setSeen((current) => {
      const before = current?.account === key ? current.value : readSeen(account)
      const value = markSeen(before, ticket)
      if (value !== before) store(key, JSON.stringify(value))
      return current?.account === key && value === before ? current : { account: key, value }
    })
  }, [])
  const signedIn = useCallback(
    (account: JiraAccount | null) => {
      client.removeQueries({ predicate: (query) => query.queryKey[0] !== 'account' })
      select('')
      setSearch('')
      setReconnecting(false)
      client.setQueryData(['account'], account)
    },
    [client],
  )
  /** Shows a confirmed change everywhere at once, then lets the lists catch up. */
  const changed = useCallback(
    (ticket: JiraTicket) => {
      client.setQueriesData<Pages>(
        { queryKey: ['tickets'] },
        (data) =>
          data && {
            ...data,
            pages: data.pages.map((page) => ({
              ...page,
              tickets: page.tickets.map((item) => (item.key === ticket.key ? ticket : item)),
            })),
          },
      )
      client.setQueryData<JiraTicketDetail>(
        ['ticket', ticket.key],
        (detail) => detail && { ...detail, ...ticket },
      )
      void client.invalidateQueries({ queryKey: ['tickets'] })
      void client.invalidateQueries({ queryKey: ['transitions', ticket.key] })
    },
    [client],
  )
  return useMemo(
    () => ({
      services,
      client,
      view,
      setView,
      placesFor,
      setPlace,
      star,
      bundlesFor,
      combine,
      separate,
      selected,
      select,
      search,
      setSearch,
      openOnly,
      setOpenOnly,
      reconnecting,
      setReconnecting,
      refresh,
      setRefresh,
      refreshNow,
      returned,
      alertsOn,
      setAlertsOn,
      openWatched,
      seenFor,
      see,
      signedIn,
      changed,
    }),
    [
      services,
      client,
      view,
      setView,
      placesFor,
      setPlace,
      star,
      bundlesFor,
      combine,
      separate,
      selected,
      search,
      openOnly,
      reconnecting,
      refresh,
      setRefresh,
      refreshNow,
      returned,
      alertsOn,
      setAlertsOn,
      openWatched,
      seenFor,
      see,
      signedIn,
      changed,
    ],
  )
}

const JiraContext = createContext<ReturnType<typeof useJiraState> | null>(null)

/** Outlives the Jira screen, so coming back to it continues where the person left off. */
export function JiraProvider({
  services,
  children,
}: {
  services: JiraServices
  children: ReactNode
}) {
  return <JiraContext.Provider value={useJiraState(services)}>{children}</JiraContext.Provider>
}

export function useJira() {
  const jira = useContext(JiraContext)
  if (!jira) throw new Error('Jira screens require JiraProvider.')
  return jira
}

export function useJiraAccount() {
  const { client, services } = useJira()
  return useQuery(
    { queryKey: ['account'], queryFn: services.status, staleTime: Infinity, gcTime: Infinity },
    client,
  )
}
