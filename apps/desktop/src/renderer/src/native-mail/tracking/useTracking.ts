import { useQueries, useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { nativeMailKeys } from '../../native-mail-cache'
import { useSavedPreference } from '../../saved-preference'
import type { NativeList, NativeMailClient, NativeMessage } from '../contracts'
import { useNativeMailCache } from '../runtime'
import {
  noRule,
  rememberSeen,
  senderSearches,
  snapshot,
  threadKeyOf,
  topicOf,
  trackedTopics,
  validTrackingRules,
  type TrackedProject,
  type TrackingRule,
  type TrackingRules,
} from './tracking'

type Directory = { projects: TrackedProject[] }
/** Where projects and their linked conversations are saved. */
export type TrackingStore = {
  list: (accountId: string) => Promise<Directory>
  edit: (
    accountId: string,
    edit:
      | { kind: 'create'; id: string; name: string }
      | { kind: 'rename'; projectId: string; name: string }
      | { kind: 'unlink'; projectId: string; threadKey: string },
  ) => Promise<Directory>
  link: (
    accountId: string,
    projectId: string,
    emailId: string,
    subject: string,
  ) => Promise<Directory>
}
export const trackingPreference = 'tracked-mail'
const noRules: TrackingRules = {}
const noProjects: TrackedProject[] = []
const noMessages: NativeMessage[] = []
const searchAge = 5 * 60_000
const listData = (results: { data?: NativeList; isError: boolean }[]) => ({
  lists: results.map((result) => result.data),
  failed: results.some((result) => result.isError),
})

export function useTracking({
  enabled,
  store,
  client,
  accountId,
  allMailId,
  inbox,
  searching,
}: {
  enabled: boolean
  store: TrackingStore
  client: Pick<NativeMailClient, 'query'>
  accountId: string
  /** The folder that holds archived mail too. Without it, topics show inbox mail and links. */
  allMailId?: string
  /** The loaded inbox, while it is on screen. */
  inbox?: readonly NativeMessage[]
  searching: boolean
}) {
  const cache = useNativeMailCache()
  const [rules, setRules] = useSavedPreference<TrackingRules>(
    accountId,
    trackingPreference,
    noRules,
    validTrackingRules,
  )
  const directoryKey = useMemo(() => ['mail-projects', accountId] as const, [accountId])
  const directory = useQuery(
    { queryKey: directoryKey, queryFn: () => store.list(accountId), enabled },
    cache.client,
  )
  const projects = directory.data?.projects ?? noProjects
  const saveDirectory = (next: Directory) => cache.client.setQueryData(directoryKey, next)

  const searches = useMemo(
    () =>
      enabled && allMailId
        ? projects.flatMap(({ id }) => (rules[id] ? senderSearches(rules[id].senders) : []))
        : [],
    [enabled, allMailId, projects, rules],
  )
  const keys = [...new Set(searches)].map((query) =>
    nativeMailKeys.list('gmail', accountId, allMailId ?? '', 0, 50, query),
  )
  const found = useQueries(
    {
      queries: keys.map((queryKey) => ({
        queryKey,
        queryFn: () => client.query(accountId, allMailId!, 0, 50, queryKey[7]),
        enabled: searching,
        staleTime: searchAge,
      })),
      combine: listData,
    },
    cache.client,
  )
  const pending = useSyncExternalStore(cache.changes.subscribe, cache.changes.getSnapshot)
  const keyScope = JSON.stringify(keys)
  const searched = useMemo(
    () =>
      found.lists.flatMap((list, index) =>
        list && keys[index] ? cache.changes.project(keys[index], list).emails : [],
      ),
    // The scope stands for the keys, and the snapshot for the pending changes.
    [cache, found.lists, keyScope, pending],
  )
  const topics = useMemo(
    () => trackedTopics(projects, rules, inbox ?? noMessages, searched),
    [projects, rules, inbox, searched],
  )
  useEffect(() => {
    if (!inbox || !projects.length) return
    const messages = [...inbox, ...searched]
    // Checked first, because every write saves the preference again.
    if (rememberSeen(rules, projects, messages, inbox) !== rules)
      setRules((current) => rememberSeen(current, projects, messages, inbox))
  }, [projects, rules, inbox, searched, setRules])

  const change = (id: string, update: (rule: TrackingRule) => TrackingRule) =>
    setRules((current) => ({ ...current, [id]: update(current[id] ?? noRule) }))
  const find = useCallback(
    (message: NativeMessage) => topicOf(message, projects, rules),
    [projects, rules],
  )

  /** Starts tracking these conversations, in a new project or one that exists. */
  async function track(
    target: { id: string } | { name: string },
    messages: readonly NativeMessage[],
    senders: readonly string[],
  ) {
    let id: string
    if ('id' in target) id = target.id
    else {
      id = crypto.randomUUID()
      saveDirectory(await store.edit(accountId, { kind: 'create', id, name: target.name }))
    }
    const threads = messages.map((message) => message.threadId)
    // Tracked before linking, so a connection problem part way keeps what was already added.
    change(id, (rule) => ({
      senders: [...new Set([...rule.senders, ...senders])],
      excluded: rule.excluded.filter((threadId) => !threads.includes(threadId)),
      trashed: rule.trashed.filter((threadId) => !threads.includes(threadId)),
      seen: {
        ...rule.seen,
        ...Object.fromEntries(messages.map((message) => [message.threadId, snapshot(message)])),
      },
    }))
    try {
      for (const message of messages)
        saveDirectory(await store.link(accountId, id, message.id, message.subject ?? ''))
    } catch (cause) {
      throw new TrackingError(id, cause)
    }
    return id
  }
  /** Takes one conversation out, and keeps it out if its sender is followed. */
  async function remove(message: NativeMessage) {
    const project = find(message)
    if (!project) return
    const threadKey = threadKeyOf(message.threadId)
    if (threadKey && project.items.some((item) => item.threadKey === threadKey))
      saveDirectory(
        await store.edit(accountId, { kind: 'unlink', projectId: project.id, threadKey }),
      )
    change(project.id, (rule) => {
      const { [message.threadId]: _, ...seen } = rule.seen
      return { ...rule, seen, excluded: [...new Set([...rule.excluded, message.threadId])] }
    })
  }
  /** Puts the topic away. Its project and links stay. */
  function stop(id: string) {
    setRules((current) => {
      const { [id]: _, ...rest } = current
      return rest
    })
  }
  async function update(id: string, name: string, senders: string[]) {
    if (projects.find((project) => project.id === id)?.name !== name)
      saveDirectory(await store.edit(accountId, { kind: 'rename', projectId: id, name }))
    change(id, (rule) => ({ ...rule, senders }))
  }
  /** Keeps mail the user threw away from staying in its topic. */
  function trashed(messages: readonly NativeMessage[]) {
    for (const message of messages) {
      const project = find(message)
      if (project)
        change(project.id, (rule) => ({
          ...rule,
          trashed: [...new Set([...rule.trashed, message.threadId])],
        }))
    }
  }
  return {
    projects,
    rules,
    topics,
    find,
    track,
    remove,
    stop,
    update,
    trashed,
    ready: directory.data !== undefined,
    /** Set when tracked mail could not be read at all, or only the inbox part of it could. */
    problem: Object.keys(rules).length
      ? directory.isError
        ? ('all' as const)
        : found.failed
          ? ('older' as const)
          : undefined
      : undefined,
    reload: useCallback(() => {
      void cache.client.invalidateQueries({ queryKey: directoryKey })
      void cache.client.refetchQueries({
        predicate: ({ queryKey, state }) =>
          state.status === 'error' && queryKey[2] === accountId && queryKey[3] === 'list',
      })
    }, [cache, directoryKey, accountId]),
  }
}
export type Tracking = ReturnType<typeof useTracking>

/** Linking stopped part way. The topic exists, so trying again should add to it. */
export class TrackingError extends Error {
  constructor(
    readonly topicId: string,
    cause: unknown,
  ) {
    super(typeof cause === 'string' ? cause : 'Could not add every email. Try again.')
  }
}
