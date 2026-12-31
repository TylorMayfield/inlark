import { useQuery } from '@tanstack/react-query'
import { useCallback, useMemo, useState } from 'react'
import { nativeMailKeys, nativeMailRefreshInterval } from '../../native-mail-cache'
import { useSavedPreference } from '../../saved-preference'
import { smartCategories, type SenderRule } from '../../smart-inbox'
import type { NativeMailClient, NativeMessage } from '../contracts'
import { queryRecentNativeMessages } from '../precache'
import { rankCorrespondents } from '../compose/recipients'
import type { Answers } from '../answers/answers'
import { useNativeMailCache } from '../runtime'
import { importantInbox, visibleMessages, type Correspondents } from './importance'

type SavedRules = Record<string, SenderRule>
export const senderRulesPreference = 'sender-rules'
function validRules(value: unknown): value is SavedRules {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every(
      (rule: unknown) =>
        typeof rule === 'object' &&
        rule !== null &&
        (!('priority' in rule) || typeof rule.priority === 'boolean') &&
        (!('category' in rule) || smartCategories.some((category) => category === rule.category)),
    )
  )
}
const noRules: SavedRules = {}

/** What the user decided about each sender, kept on this device for each account. */
export function useSenderRules(accountId: string) {
  const [saved, setSaved] = useSavedPreference<SavedRules>(
    accountId,
    senderRulesPreference,
    noRules,
    validRules,
  )
  const rules = useMemo(() => new Map(Object.entries(saved)), [saved])
  const change = (sender: string, changes: SenderRule) => {
    if (!sender) return
    setSaved((current) => {
      const { [sender]: previous, ...rest } = current
      const merged = { ...previous, ...changes }
      return merged.category === undefined && merged.priority === undefined
        ? rest
        : { ...rest, [sender]: merged }
    })
  }
  return { rules, change }
}

const correspondentsAge = 30 * 60_000
/**
 * Reads the addresses and conversations of recent sent mail. A search returns Gmail's own
 * conversation ids, which plain Sent pages do not.
 */
async function loadCorrespondents(
  client: Pick<NativeMailClient, 'query' | 'recent'>,
  accountId: string,
  sentFolderId: string,
  known: boolean,
): Promise<Correspondents & { partial?: boolean }> {
  const sent = await queryRecentNativeMessages(
    client,
    accountId,
    sentFolderId,
    100,
    'newer_than:180d',
  )
  // Forgetting half of the people would rearrange the inbox until the account is back.
  if (sent.missing && known) throw new Error('An account’s sent mail couldn’t be read.')
  const people = rankCorrespondents(sent.emails)
  return {
    people,
    addresses: people.map(({ email }) => email),
    threads: sent.emails.map((message) => [message.threadId, message.receivedAt ?? null]),
    ...(sent.missing ? { partial: true } : {}),
  }
}

/** Who the user writes to. Everything that asks shares one request. */
export function useCorrespondents(
  client: Pick<NativeMailClient, 'query' | 'recent'>,
  accountId: string,
  sentFolderId: string | undefined,
  enabled: boolean,
) {
  const { client: queries } = useNativeMailCache()
  const queryKey = nativeMailKeys.correspondents(accountId)
  return useQuery(
    {
      queryKey,
      queryFn: () =>
        loadCorrespondents(client, accountId, sentFolderId!, !!queries.getQueryData(queryKey)),
      enabled: enabled && !!sentFolderId,
      staleTime: ({ state }) =>
        state.data?.partial ? nativeMailRefreshInterval : correspondentsAge,
      refetchInterval: ({ state }) => (state.data?.partial ? nativeMailRefreshInterval : false),
    },
    queries,
  ).data
}

export function useImportantInbox({
  enabled,
  client,
  accountId,
  ownAddresses,
  sentFolderId,
  messages,
  rules,
  held,
  answers,
  now,
}: {
  enabled: boolean
  client: Pick<NativeMailClient, 'query' | 'recent'>
  accountId: string
  ownAddresses: readonly string[]
  sentFolderId?: string
  messages: readonly NativeMessage[]
  rules: ReadonlyMap<string, SenderRule>
  /** Mail that keeps its place although it has been read. */
  held?: ReadonlySet<string>
  /** What the emails say about codes, parcels and bills. */
  answers?: Answers
  now: number
}) {
  const people = useCorrespondents(client, accountId, sentFolderId, enabled)
  const context = useMemo(() => {
    const addresses = new Set(people?.addresses)
    // Notes to self are not mail from someone else.
    for (const own of ownAddresses) addresses.delete(own.trim().toLowerCase())
    return { rules, addresses, threads: new Map(people?.threads), answers, now }
  }, [people, ownAddresses, rules, answers, now])
  const inbox = useMemo(
    () => (enabled ? importantInbox(messages, context, held) : undefined),
    [enabled, messages, context, held],
  )
  const [opened, setOpened] = useState<{ accountId: string; parts: ReadonlySet<string> }>({
    accountId,
    parts: new Set(),
  })
  const open = useMemo(
    () => (opened.accountId === accountId ? opened.parts : new Set<string>()),
    [opened, accountId],
  )
  const toggle = useCallback(
    (part: string) =>
      setOpened((current) => {
        const parts = new Set(current.accountId === accountId ? current.parts : [])
        if (!parts.delete(part)) parts.add(part)
        return { accountId, parts }
      }),
    [accountId],
  )
  const visible = useMemo(() => (inbox ? visibleMessages(inbox, open) : []), [inbox, open])
  return { inbox, context, open, toggle, visible }
}
