import { useQuery } from '@tanstack/react-query'
import { useCallback, useMemo, useState } from 'react'
import { nativeMailKeys } from '../../native-mail-cache'
import { useSavedPreference } from '../../saved-preference'
import { smartCategories, type SenderRule } from '../../smart-inbox'
import type { NativeMailClient, NativeMessage } from '../contracts'
import { rankCorrespondents } from '../compose/recipients'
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
  client: Pick<NativeMailClient, 'query'>,
  accountId: string,
  sentFolderId: string,
): Promise<Correspondents> {
  const sent = await client.query(accountId, sentFolderId, 0, 100, 'newer_than:180d')
  const people = rankCorrespondents(sent.emails)
  return {
    people,
    addresses: people.map(({ email }) => email),
    threads: sent.emails.map((message) => [message.threadId, message.receivedAt ?? null]),
  }
}

/** Who the user writes to. Everything that asks shares one request. */
export function useCorrespondents(
  client: Pick<NativeMailClient, 'query'>,
  accountId: string,
  sentFolderId: string | undefined,
  enabled: boolean,
) {
  return useQuery(
    {
      queryKey: nativeMailKeys.correspondents(accountId),
      queryFn: () => loadCorrespondents(client, accountId, sentFolderId!),
      enabled: enabled && !!sentFolderId,
      staleTime: correspondentsAge,
    },
    useNativeMailCache().client,
  ).data
}

export function useImportantInbox({
  enabled,
  client,
  accountId,
  ownAddress,
  sentFolderId,
  messages,
  rules,
  held,
  now,
}: {
  enabled: boolean
  client: Pick<NativeMailClient, 'query'>
  accountId: string
  ownAddress?: string
  sentFolderId?: string
  messages: readonly NativeMessage[]
  rules: ReadonlyMap<string, SenderRule>
  /** Mail that keeps its place although it has been read. */
  held?: ReadonlySet<string>
  now: number
}) {
  const people = useCorrespondents(client, accountId, sentFolderId, enabled)
  const context = useMemo(() => {
    const addresses = new Set(people?.addresses)
    // Notes to self are not mail from someone else.
    if (ownAddress) addresses.delete(ownAddress.trim().toLowerCase())
    return { rules, addresses, threads: new Map(people?.threads), now }
  }, [people, ownAddress, rules, now])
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
