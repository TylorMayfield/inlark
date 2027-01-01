import { useEffect, useEffectEvent, useRef } from 'react'
import { nativeMailKeys } from '../../native-mail-cache'
import { useNotch } from '../../notch/runtime'
import { lastTold, tell } from '../../notch/told'
import { smartSender } from '../../smart-inbox'
import { parcelNeedsYou, parcels, type Answers } from '../answers/answers'
import { dayOf } from '../answers/dates'
import { mayHaveParcel } from '../answers/parcels'
import { useAnswers } from '../answers/useAnswers'
import { splitId } from '../combined-ids'
import type { NativeGmailClient, NativeMessage } from '../contracts'
import { useNativeMailCache } from '../runtime'

const none: readonly NativeMessage[] = []
const isToday = ({ receivedAt }: NativeMessage, now: number) =>
  dayOf(new Date(Date.parse(receivedAt ?? '') || 0)) === dayOf(new Date(now))

export type ParcelOut = { id: string; sender: string; message: NativeMessage; mail: string[] }

/** Parcels out for delivery today whose email hasn’t been read, going by their latest news. */
export function parcelsOut(
  messages: readonly NativeMessage[],
  answers: Answers,
  now: number,
): ParcelOut[] {
  return parcels(messages, answers).flatMap(({ key, messages: group, news, at }) => {
    if (news.status !== 'out' || !parcelNeedsYou('out', at, now)) return []
    const message = group.find(({ id }) => {
      const answer = answers.get(id)
      return answer?.kind === 'parcel' && answer.status === 'out'
    })
    if (!message || message.keywords?.$seen) return []
    return [
      {
        id: `parcel:${key}`,
        sender: message.from?.[0]?.name?.trim() || smartSender(message) || '',
        message,
        mail: group.map(({ id }) => splitId(id).id),
      },
    ]
  })
}

/** Says in the notch, once for each parcel, that it is out for delivery. */
export function useParcelAlerts({
  enabled,
  accountId,
  inbox = none,
  now,
  gmail,
  open,
}: {
  enabled: boolean
  accountId: string
  inbox: readonly NativeMessage[] | undefined
  now: number
  gmail: Pick<NativeGmailClient, 'message'>
  open: (id: string) => void
}) {
  const notch = useNotch()
  const on = enabled && !!notch
  const { client } = useNativeMailCache()
  const { answers, unread } = useAnswers(accountId, inbox, on, now)
  const shown = useRef<string[]>([])

  useEffect(() => {
    // The inbox reads most of these by itself, but not while another folder is open.
    for (const message of unread)
      if (mayHaveParcel(message) && !message.keywords?.$seen && isToday(message, now))
        void client.prefetchQuery({
          queryKey: nativeMailKeys.message('gmail', accountId, message.id),
          queryFn: () => gmail.message(accountId, message.id),
          staleTime: Infinity,
        })
  }, [client, accountId, gmail, unread, now])

  const look = useEffectEvent(() => {
    const out = on ? parcelsOut(inbox, answers, Date.now()) : []
    const current = out.map(({ id }) => id)
    const gone = shown.current.filter((id) => !current.includes(id))
    // Delivered, read or archived since.
    if (gone.length) notch?.withdraw(gone)
    shown.current = shown.current.filter((id) => current.includes(id))
    for (const { id, sender, message, mail } of out) {
      const told = mail.some((email) => lastTold(`mail:${email}`) !== undefined)
      // The shop and the carrier may both write about the same delivery.
      for (const email of mail)
        if (lastTold(`mail:${email}`) === undefined) tell(`mail:${email}`, Date.now())
      if (told) continue
      shown.current.push(id)
      notch?.announce({
        id,
        kind: 'parcel',
        title: 'Parcel out for delivery',
        detail: sender,
        until: new Date().setHours(24, 0, 0, 0),
        action: 'Open',
        run: () => open(message.id),
      })
    }
  })
  useEffect(() => look(), [on, inbox, answers])
}
