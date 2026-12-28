import { useQueries } from '@tanstack/react-query'
import { useMemo } from 'react'
import { nativeMailKeys } from '../../native-mail-cache'
import type { NativeMailClient } from '../contracts'
import { useNativeMailCache } from '../runtime'
import { historyLimit, historySearch, senderHistory, type SenderHistory } from './catch-up'

const historyAge = 30 * 60_000
const atOnce = 3
const settled = (results: { data?: SenderHistory; isPending: boolean }[]) =>
  // Not knowing is no reason to say someone never opens a sender.
  results.map(({ data, isPending }) => (isPending ? undefined : (data ?? null)))

/** Whether recent mail from each sender was ever opened, wherever it was filed. */
export function useSenderHistories({
  client,
  accountId,
  allMailId,
  senders,
}: {
  client: Pick<NativeMailClient, 'query'>
  accountId: string
  /** Archived mail lives here. Without it there is no telling, so no sender is looked up. */
  allMailId?: string
  senders: readonly string[]
}): ReadonlyMap<string, SenderHistory> {
  const { client: queries } = useNativeMailCache()
  const checked = allMailId ? senders : []
  const key = (sender: string) => nativeMailKeys.senderHistory(accountId, sender)
  const unsettled = checked.filter(
    (sender) => (queries.getQueryState(key(sender))?.status ?? 'pending') === 'pending',
  )
  // A few at a time, so the searches never hold up opening or archiving mail.
  const waiting = new Set(unsettled.slice(atOnce))
  const results = useQueries(
    {
      queries: checked.map((sender) => ({
        queryKey: key(sender),
        queryFn: async () => {
          const found = await client.query(
            accountId,
            allMailId!,
            0,
            historyLimit,
            historySearch(sender),
          )
          // The mail that is missing could be the mail that was opened.
          return found.missing ? null : senderHistory(sender, found.emails)
        },
        enabled: !waiting.has(sender),
        staleTime: historyAge,
        retry: false,
      })),
      combine: settled,
    },
    queries,
  )
  const scope = JSON.stringify(checked)
  return useMemo(
    () =>
      new Map(
        checked.flatMap((sender, index) => {
          const history = results[index]
          return history === undefined ? [] : [[sender, history] as const]
        }),
      ),
    // The scope stands for the senders.
    [results, scope],
  )
}
