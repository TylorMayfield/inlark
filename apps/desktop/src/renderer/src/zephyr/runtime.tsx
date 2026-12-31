import { QueryClient, useQuery, type QueryFilters } from '@tanstack/react-query'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { JiraAccount } from '../jira/contracts'
import { jiraError } from '../jira/model'
import { useJira, useJiraAccount } from '../jira/runtime'
import type {
  ZephyrCaseDetail,
  ZephyrCycle,
  ZephyrCycleList,
  ZephyrCycleTests,
  ZephyrLibrary,
  ZephyrServices,
  ZephyrTestDetail,
  ZephyrTestList,
  ZephyrView,
} from './contracts'
import { recordLast, type ZephyrFilters } from './library'
import { addTest, chosenProjects, replaceTest } from './model'
import { SavedZephyr } from './saved'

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

/** Text that isn't in Zephyr yet, kept so closing the test or the app never loses it. */
export const draft = {
  read: (site: string, test: string, field: string) =>
    stored(`zephyr-draft:${site}:${test}:${field}`),
  write: (site: string, test: string, field: string, text: string | null) =>
    store(`zephyr-draft:${site}:${test}:${field}`, text),
}

/** What was chosen last time, where that is usually right again. */
export const remembered = {
  read: (site: string, what: string) => stored(`zephyr-last:${site}:${what}`),
  write: (site: string, what: string, value: string) => store(`zephyr-last:${site}:${what}`, value),
}

/** The dialog that is open. */
export type ZephyrForm =
  | { kind: 'cycle' }
  | { kind: 'fill'; cycle: { key: string; name: string } }
  | { kind: 'run'; test?: { key: string; name: string } }

const ownerOf = (account: JiraAccount) => `${account.site}:${account.id}`
const projectsKey = (account: JiraAccount) => `zephyr-projects:${account.site}:${account.id}`

/** Zephyr limits how often it may be asked, so lists are renewed calmly. */
const calm = { staleTime: 5 * 60_000, refetchInterval: 10 * 60_000 }

/** Lists that are about this project. Their keys end with the projects they show. */
const showsProject =
  (project: string) =>
  ({ queryKey }: { queryKey: readonly unknown[] }) =>
    Array.isArray(queryKey[3]) && queryKey[3].includes(project)

function useZephyrState(services: ZephyrServices) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // Coming back to something read before shows it at once, however long ago that was.
            gcTime: Infinity,
            retry: (count, cause) => count < 1 && jiraError(cause).kind === 'network',
          },
        },
      }),
  )
  const [saved] = useState(() => new SavedZephyr(client))
  /** The account whose saved tests were brought back. */
  const [opened, setOpened] = useState('')
  const openSaved = useCallback(
    (owner: string) => void saved.open(owner).then(() => setOpened(owner)),
    [saved],
  )
  const forget = useCallback(
    /** Whose tests may stay, if they are the ones that are here. */
    (owner?: string) => {
      if (owner && saved.holds(owner)) return
      void saved.clear()
      setOpened('')
    },
    [saved],
  )
  const [view, showView] = useState<ZephyrView>(() => {
    const last = stored('zephyr-view')
    return last === 'cycles' || last === 'library' || last === 'recent' ? last : 'mine'
  })
  const [cycle, showCycle] = useState('')
  const [selected, setSelected] = useState('')
  /** A run opened from its test case. */
  const [run, openRun] = useState('')
  const [folder, openFolder] = useState('')
  /** The key of the test case being written, or 'new'. */
  const [editing, setEditing] = useState('')
  const [form, setForm] = useState<ZephyrForm | null>(null)
  const [onlyMine, setOnlyMine] = useState(false)
  const [filters, setFilters] = useState<ZephyrFilters>({})
  const [filter, setFilter] = useState('')
  const [replacing, setReplacing] = useState(false)
  const [chosen, setChosen] = useState<{ account: string; saved: string }>()

  const select = useCallback((id: string) => {
    setSelected(id)
    openRun('')
    setEditing('')
  }, [])
  const openCycle = useCallback(
    (key: string) => {
      showCycle(key)
      select('')
      setFilter('')
    },
    [select],
  )
  const setView = useCallback(
    (next: ZephyrView) => {
      showView(next)
      openCycle('')
      store('zephyr-view', next)
    },
    [openCycle],
  )
  const savedProjects = useCallback(
    (account: JiraAccount) =>
      chosen?.account === projectsKey(account) ? chosen.saved : stored(projectsKey(account)),
    [chosen],
  )
  const chooseProjects = useCallback((account: JiraAccount, projects: string[]) => {
    const saved = JSON.stringify(projects)
    setChosen({ account: projectsKey(account), saved })
    store(projectsKey(account), saved)
  }, [])
  const refreshNow = useCallback(
    () => void client.invalidateQueries({ predicate: (query) => query.queryKey[0] !== 'key' }),
    [client],
  )
  const connected = useCallback(
    (key: { site: string } | null) => {
      forget()
      openCycle('')
      openFolder('')
      setFilters({})
      setForm(null)
      setReplacing(false)
      client.setQueryData(['key'], key)
    },
    [client, forget, openCycle],
  )
  /**
   * Changes what is shown without calling it new: only one test in it is, and the rest is as old as
   * it was.
   */
  const patch = useCallback(
    <T,>(filters: QueryFilters, change: (data: T | undefined) => T | undefined) => {
      for (const { queryKey, state } of client.getQueryCache().findAll(filters))
        client.setQueryData<T>(queryKey, change, { updatedAt: state.dataUpdatedAt })
    },
    [client],
  )
  /** Shows a confirmed change everywhere at once. */
  const changed = useCallback(
    (site: string, test: ZephyrTestDetail) => {
      client.setQueryData(['test', site, test.id], test)
      patch<ZephyrTestList>(
        { queryKey: ['mine'] },
        (list) => list && { ...list, tests: replaceTest(list.tests, test) },
      )
      patch<ZephyrTestList>(
        { queryKey: ['recent'] },
        (list) => list && { ...list, tests: replaceTest(list.tests, test) },
      )
      patch<ZephyrCycleTests>(
        { queryKey: ['cycle'] },
        (list) => list && { ...list, tests: replaceTest(list.tests, test) },
      )
      patch<ZephyrLibrary>(
        { queryKey: ['library'] },
        (list) => list && { ...list, cases: list.cases.map((item) => recordLast(item, test)) },
      )
      patch<ZephyrCaseDetail>(
        { queryKey: ['case', site, test.case] },
        (item) => item && { ...recordLast(item, test), runs: replaceTest(item.runs, test) },
      )
    },
    [client, patch],
  )
  /** Shows a saved or new test case everywhere at once. */
  const caseSaved = useCallback(
    (site: string, detail: ZephyrCaseDetail) => {
      client.setQueryData(['case', site, detail.key], detail)
      patch<ZephyrLibrary>(
        { queryKey: ['library'], predicate: showsProject(detail.project) },
        (list) => {
          if (!list) return list
          const known = list.cases.some((item) => item.key === detail.key)
          return {
            ...list,
            cases: known
              ? list.cases.map((item) => (item.key === detail.key ? detail : item))
              : [...list.cases, detail],
          }
        },
      )
    },
    [client, patch],
  )
  const cycleCreated = useCallback(
    (cycle: ZephyrCycle) =>
      patch<ZephyrCycleList>(
        { queryKey: ['cycles'], predicate: showsProject(cycle.project) },
        (list) => list && { ...list, cycles: [...list.cycles, cycle] },
      ),
    [patch],
  )
  /** Tests were added to a cycle, which changes what is to run. */
  const cycleFilled = useCallback(() => {
    void client.invalidateQueries({ queryKey: ['cycle'] })
    void client.invalidateQueries({ queryKey: ['mine'] })
    void client.invalidateQueries({ queryKey: ['case'] })
  }, [client])
  const runLogged = useCallback(
    (site: string, test: ZephyrTestDetail) => {
      changed(site, test)
      patch<ZephyrTestList>(
        { queryKey: ['recent'], predicate: showsProject(test.project) },
        (list) => (list && test.ended ? { ...list, tests: addTest(list.tests, test) } : list),
      )
      patch<ZephyrCaseDetail>(
        { queryKey: ['case', site, test.case] },
        (item) => item && { ...item, runs: addTest(item.runs, test) },
      )
      void client.invalidateQueries({ queryKey: ['cycle'] })
      void client.invalidateQueries({ queryKey: ['mine'] })
    },
    [client, changed, patch],
  )
  return useMemo(
    () => ({
      opened,
      openSaved,
      forget,
      editing,
      setEditing,
      form,
      setForm,
      onlyMine,
      setOnlyMine,
      caseSaved,
      cycleCreated,
      cycleFilled,
      runLogged,
      services,
      client,
      view,
      setView,
      cycle,
      openCycle,
      selected,
      select,
      run,
      openRun,
      folder,
      openFolder,
      filters,
      setFilters,
      filter,
      setFilter,
      replacing,
      setReplacing,
      savedProjects,
      chooseProjects,
      refreshNow,
      connected,
      changed,
    }),
    [
      opened,
      openSaved,
      forget,
      editing,
      form,
      onlyMine,
      caseSaved,
      cycleCreated,
      cycleFilled,
      runLogged,
      services,
      client,
      view,
      setView,
      cycle,
      openCycle,
      selected,
      select,
      run,
      folder,
      filters,
      filter,
      replacing,
      savedProjects,
      chooseProjects,
      refreshNow,
      connected,
      changed,
    ],
  )
}

const ZephyrContext = createContext<ReturnType<typeof useZephyrState> | null>(null)

/** Outlives the Zephyr screen, so coming back to it continues where the person left off. */
export function ZephyrProvider({
  services,
  children,
}: {
  services: ZephyrServices
  children: ReactNode
}) {
  const zephyr = useZephyrState(services)
  const { forget } = zephyr
  // Watches who is signed in to Jira without asking, which would read the credential store early.
  const jira = useJira()
  const { data: account } = useQuery(
    { queryKey: ['account'], queryFn: jira.services.status, enabled: false, gcTime: Infinity },
    jira.client,
  )
  const owner = account === undefined ? undefined : account && ownerOf(account)
  const before = useRef<typeof owner>(undefined)
  useEffect(() => {
    if (owner === undefined || owner === before.current) return
    // Someone else's tests, or nobody's, are not kept.
    if (owner === null || before.current) forget(owner ?? undefined)
    before.current = owner
  }, [owner, forget])
  return <ZephyrContext.Provider value={zephyr}>{children}</ZephyrContext.Provider>
}

export function useZephyr() {
  const zephyr = useContext(ZephyrContext)
  if (!zephyr) throw new Error('Zephyr screens require ZephyrProvider.')
  return zephyr
}

/** The saved key, and the Jira account it works with. */
export function useZephyrKey() {
  const { client, services, opened, openSaved } = useZephyr()
  const jira = useJiraAccount()
  const key = useQuery(
    { queryKey: ['key'], queryFn: services.status, staleTime: Infinity, gcTime: Infinity },
    client,
  )
  const account = jira.data ?? null
  const matching = account && key.data?.site === account.site ? account : null
  const owner = matching && ownerOf(matching)
  const opening = !!owner && opened !== owner
  useEffect(() => {
    if (opening) openSaved(owner)
  }, [opening, owner, openSaved])
  return {
    jira,
    key,
    account,
    /** Both are there and belong together, and the tests saved here are still being read. */
    opening,
    /** Set once both are there and belong together. */
    ready: opening ? null : matching,
  }
}

export function useProjects(account: JiraAccount | null) {
  const { client, services, savedProjects } = useZephyr()
  const query = useQuery(
    {
      queryKey: ['projects', account?.site, account?.id],
      queryFn: services.projects,
      staleTime: 60 * 60_000,
      enabled: !!account,
    },
    client,
  )
  return {
    ...query,
    chosen: account && query.data ? chosenProjects(query.data, savedProjects(account)) : undefined,
  }
}

export function useMyTests(account: JiraAccount | null) {
  const { client, services } = useZephyr()
  const { chosen } = useProjects(account)
  return useQuery(
    {
      queryKey: ['mine', account?.site, account?.id, chosen],
      queryFn: () => services.mine(chosen!),
      enabled: !!chosen?.length,
      ...calm,
    },
    client,
  )
}

export function useRecent(account: JiraAccount, enabled: boolean) {
  const { client, services } = useZephyr()
  const { chosen } = useProjects(account)
  return useQuery(
    {
      queryKey: ['recent', account.site, account.id, chosen],
      queryFn: () => services.recent(chosen!),
      enabled: enabled && !!chosen?.length,
      ...calm,
    },
    client,
  )
}

export function useOptions(account: JiraAccount, project: string, form: 'case' | 'cycle' | 'run') {
  const { client, services } = useZephyr()
  return useQuery(
    {
      queryKey: ['options', account.site, project, form],
      queryFn: () => services.options(project, form),
      staleTime: 30 * 60_000,
      enabled: !!project,
    },
    client,
  )
}

export function useCycles(account: JiraAccount | null, enabled: boolean) {
  const { client, services } = useZephyr()
  const { chosen } = useProjects(account)
  return useQuery(
    {
      queryKey: ['cycles', account?.site, account?.id, chosen],
      queryFn: () => services.cycles(chosen!),
      enabled: enabled && !!chosen?.length,
      ...calm,
    },
    client,
  )
}

export function useCycle(account: JiraAccount, key: string) {
  const { client, services } = useZephyr()
  return useQuery(
    {
      queryKey: ['cycle', account.site, account.id, key],
      queryFn: () => services.cycle(key),
      enabled: !!key,
      ...calm,
    },
    client,
  )
}

export function useLibrary(account: JiraAccount | null) {
  const { client, services } = useZephyr()
  const { chosen } = useProjects(account)
  return useQuery(
    {
      queryKey: ['library', account?.site, account?.id, chosen],
      queryFn: () => services.library(chosen!),
      enabled: !!chosen?.length,
      ...calm,
    },
    client,
  )
}

export function useCase(account: JiraAccount, key: string) {
  const { client, services } = useZephyr()
  return useQuery(
    {
      queryKey: ['case', account.site, key],
      queryFn: () => services.case(key),
      staleTime: 5 * 60_000,
    },
    client,
  )
}

export function useTest(account: JiraAccount, id: string) {
  const { client, services } = useZephyr()
  return useQuery(
    {
      queryKey: ['test', account.site, id],
      queryFn: () => services.test(id),
      staleTime: 60_000,
    },
    client,
  )
}
