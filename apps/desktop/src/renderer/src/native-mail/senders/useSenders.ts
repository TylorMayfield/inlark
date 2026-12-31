import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { NativeMessage } from '../contracts'
import { useNativeMailCache, useNativeMailServices } from '../runtime'
import {
  arrivals,
  clearedText,
  clearOut,
  groupSenders,
  undoClear,
  type ClearChoice,
  type FilledSender,
  type KeptOutSenders,
} from './senders'

const scanAge = 5 * 60_000
/** New mail is archived when it shows up in the inbox. This catches what the list doesn't show. */
const cadence = 15 * 60_000
const nobody: KeptOutSenders = new Map()

/** What clearing a sender came to, for the row it was started from. */
export type Clearing = {
  state: 'pending' | 'success' | 'error' | 'undone'
  text: string
  activityId: number
  at: number
}

/** Who fills the inbox of these accounts, clearing them out, and keeping them out. */
export function useSenders({
  accountId,
  members,
  enabled,
  idle,
  inbox,
  onChanged,
}: {
  /** The mailbox on screen, which can be several accounts. */
  accountId: string
  members: readonly { id: string }[]
  enabled: boolean
  /** Whether mail can move without pulling it from under the reader. */
  idle: boolean
  inbox?: readonly NativeMessage[]
  onChanged: () => void
}) {
  const { senders: store, gmail } = useNativeMailServices()
  const { client: queries, activity } = useNativeMailCache()
  const available = enabled && !!store
  const ids = members.map(({ id }) => id)
  const scope = JSON.stringify(ids)
  const keptOutKey = ['native-mail-kept-out', scope]
  const { data: keptOut = nobody } = useQuery(
    {
      queryKey: keptOutKey,
      queryFn: async (): Promise<KeptOutSenders> =>
        new Map(await Promise.all(ids.map(async (id) => [id, await store!.keptOut(id)] as const))),
      enabled: available,
      staleTime: Infinity,
    },
    queries,
  )
  const [cleared, setCleared] = useState<ReadonlyMap<string, Clearing>>(new Map())
  const busy = useRef(new Set<string>())
  const changed = useRef(onChanged)
  changed.current = onChanged

  function refresh() {
    void queries.invalidateQueries({ queryKey: keptOutKey })
    // The open list keeps its rows, so what was just cleared can still be undone there.
    void queries.invalidateQueries({ queryKey: ['native-mail-senders'], refetchType: 'none' })
    changed.current()
  }

  async function clear(sender: FilledSender, choice: ClearChoice) {
    const { address, name } = sender
    if (!store || busy.current.has(address)) return
    busy.current.add(address)
    const pending = `Clearing out ${name}…`
    const activityId = activity.start({ accountId, subject: name, text: pending })
    const show = (state: Clearing['state'], text: string) =>
      setCleared((all) => new Map(all).set(address, { state, text, activityId, at: Date.now() }))
    show('pending', 'Clearing out…')
    try {
      const result = await clearOut(store, gmail, sender, choice)
      const outcome = clearedText(name, result)
      activity.finish(activityId, outcome)
      // The activity bar has the numbers, so the row only repeats what went wrong.
      show(outcome.state, 'complete' in outcome && outcome.complete ? 'Cleared out' : outcome.text)
      if (result.receipts.length || result.added.length)
        activity.offerUndo(activityId, () => {
          void (async () => {
            const text = `Putting mail from ${name} back…`
            activity.finish(activityId, { state: 'pending', text })
            show('pending', 'Putting it back…')
            const back =
              result.unsubscribed === 'sent'
                ? { text: `Mail from ${name} is back. You’re still unsubscribed.` }
                : { text: `Mail from ${name} is back.` }
            try {
              await undoClear(store, gmail, address, result)
              activity.finish(activityId, { state: 'success', ...back })
              show('undone', back.text)
            } catch (cause) {
              const failed = `Couldn’t put all mail from ${name} back.`
              activity.finish(activityId, {
                state: 'error',
                text: failed,
                detail: typeof cause === 'string' ? cause : 'You can find it in All Mail.',
              })
              show('error', failed)
            }
            refresh()
          })()
        })
    } finally {
      busy.current.delete(address)
      refresh()
    }
  }

  async function letIn(address: string) {
    if (!store) return
    const holding = ids.filter((id) => keptOut.get(id)?.some(({ sender }) => sender === address))
    try {
      await Promise.all(holding.map((id) => store.letIn(id, address)))
    } finally {
      await queries.invalidateQueries({ queryKey: keptOutKey })
    }
  }

  // Each email is tried once. One that is back in the inbox was put there on purpose.
  const tried = useRef(new Set<string>())
  const running = useRef(false)
  const waiting = useMemo(
    () => arrivals(inbox ?? [], keptOut, accountId),
    [inbox, keptOut, accountId],
  )
  const tick = useRef<(accounts: string[]) => Promise<void>>(async () => {})
  tick.current = async (accounts) => {
    if (!store || running.current || !accounts.length) return
    running.current = true
    try {
      const moved = await Promise.allSettled(accounts.map((id) => store.tick(id)))
      // A failure needs no notice: the mail is still in the inbox, and is tried again later.
      if (moved.some((result) => result.status === 'fulfilled' && result.value)) changed.current()
    } finally {
      running.current = false
    }
  }
  useEffect(() => {
    if (!available || !idle || running.current) return
    const fresh = waiting.filter(({ id }) => !tried.current.has(id))
    if (!fresh.length) return
    for (const { id } of fresh) tried.current.add(id)
    void tick.current([...new Set(fresh.map((entry) => entry.accountId))])
  }, [available, idle, waiting])
  const holding = JSON.stringify(ids.filter((id) => keptOut.get(id)?.length))
  const due = useRef(0)
  useEffect(() => {
    if (!available || !idle || holding === '[]') return
    const check = () => {
      if (Date.now() < due.current) return
      due.current = Date.now() + cadence
      void tick.current(JSON.parse(holding) as string[])
    }
    check()
    const timer = setInterval(check, 60_000)
    return () => clearInterval(timer)
  }, [available, idle, holding])

  return { available, scope, ids, keptOut, cleared, clear, letIn }
}
export type Senders = ReturnType<typeof useSenders>

/** Counts the inbox, or just one sender's mail in it. Accounts that can't be read are left out. */
export function useSenderScan({ available, scope, ids }: Senders, only?: string, enabled = true) {
  const { senders: store } = useNativeMailServices()
  const { client } = useNativeMailCache()
  return useQuery(
    {
      queryKey: ['native-mail-senders', scope, only ?? ''],
      queryFn: async () => {
        const found = await Promise.allSettled(
          ids.map(async (accountId) => ({
            accountId,
            senders: await store!.scan(accountId, only),
          })),
        )
        const failure = found.find((result) => result.status === 'rejected')
        const read = found.flatMap((result) =>
          result.status === 'fulfilled' ? [result.value] : [],
        )
        if (failure && !read.length) throw failure.reason
        return { senders: groupSenders(read), incomplete: !!failure }
      },
      enabled: available && enabled,
      staleTime: scanAge,
      refetchOnWindowFocus: false,
    },
    client,
  )
}
