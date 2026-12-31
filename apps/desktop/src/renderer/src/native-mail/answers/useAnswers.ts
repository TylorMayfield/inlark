import { useQuery } from '@tanstack/react-query'
import { useEffect, useLayoutEffect, useMemo } from 'react'
import { nativeMailKeys } from '../../native-mail-cache'
import type { NativeBody, NativeMessage } from '../contracts'
import { useNativeMailCache } from '../runtime'
import { currentAnswers, mayHaveAnswer, readAnswer, type Answer } from './answers'

/** What each email answered, or null once it was read and had nothing to say. */
export type SavedAnswers = Record<string, Answer | null>
const none: SavedAnswers = {}
/** Far more than one inbox view shows, and small next to a single saved email. */
const maxSaved = 400

/** Adds what the emails saved on this device say. Undefined when that is nothing new. */
export function withAnswers(
  saved: SavedAnswers,
  messages: readonly NativeMessage[],
  bodyOf: (id: string) => NativeBody | undefined,
): SavedAnswers | undefined {
  const read = messages.flatMap(({ id }): [string, Answer | null][] => {
    const body = id in saved ? undefined : bodyOf(id)
    return body ? [[id, readAnswer(body) ?? null]] : []
  })
  if (!read.length) return undefined
  // A code is of no use later, so it is not kept once its email has left the list.
  const listed = new Set(messages.map(({ id }) => id))
  const kept = Object.entries(saved).filter(
    ([id, answer]) => answer?.kind !== 'code' || listed.has(id),
  )
  return Object.fromEntries([...kept, ...read].slice(-maxSaved))
}

/**
 * Reads the answers out of emails as their text is saved on this device. They are kept apart from
 * the text, so the inbox opens with them in place and no email is read twice.
 */
export function useAnswers(
  accountId: string,
  messages: readonly NativeMessage[],
  enabled: boolean,
  now: number,
) {
  const { client } = useNativeMailCache()
  const queryKey = nativeMailKeys.answers(accountId)
  const saved =
    useQuery<SavedAnswers>(
      {
        queryKey,
        queryFn: () => none,
        enabled: false,
        staleTime: Infinity,
        gcTime: Infinity,
      },
      client,
    ).data ?? none
  const wanted = useMemo(() => (enabled ? messages.filter(mayHaveAnswer) : []), [enabled, messages])
  const read = () => {
    const next = withAnswers(client.getQueryData<SavedAnswers>(queryKey) ?? none, wanted, (id) =>
      client.getQueryData<NativeBody>(nativeMailKeys.message('gmail', accountId, id)),
    )
    if (next) client.setQueryData(queryKey, next)
  }
  // Before the list is drawn, so rows don't change just after they appear.
  useLayoutEffect(read, [client, accountId, wanted])
  useEffect(() => {
    if (!wanted.length) return
    const ids = new Set(wanted.map(({ id }) => id))
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = client.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated' || event.action.type !== 'success') return
      const key = event.query.queryKey
      if (key[2] !== accountId || key[3] !== 'message' || !ids.has(String(key[4]))) return
      // Emails load a few at a time; one update covers those that arrive together.
      timer ??= setTimeout(() => {
        timer = undefined
        read()
      }, 60)
    })
    return () => {
      stop()
      if (timer) clearTimeout(timer)
    }
  }, [client, accountId, wanted])
  const answers = useMemo(
    () =>
      currentAnswers(
        messages,
        new Map(
          Object.entries(saved).flatMap(([id, answer]) => (answer ? [[id, answer] as const] : [])),
        ),
        now,
      ),
    [messages, saved, now],
  )
  /** Emails whose text would tell, but isn't on this device yet. */
  const unread = useMemo(() => wanted.filter(({ id }) => !(id in saved)), [wanted, saved])
  return { answers, unread }
}
