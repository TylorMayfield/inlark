import { nativeMailScope, type NativeMailCache } from '../native-mail-cache'
import type { NativeGmailClient } from './contracts'

export type UnsubscribeState = 'available' | 'pending' | 'accepted' | 'error'
export type UnsubscribeRequest = { state: UnsubscribeState; activityId?: number }
export type UnsubscribeTarget = {
  accountId: string
  emailId: string
  host: string
  sender?: string
  subject?: string | null
}

export const unsubscribeKey = ({ accountId, emailId, host }: UnsubscribeTarget) =>
  [...nativeMailScope('gmail', accountId), 'unsubscribe', emailId, host] as const

/** Shared by list and reader; navigation cannot lose a pending request or submit it twice. */
export async function requestUnsubscribe(
  cache: NativeMailCache,
  gmail: Pick<NativeGmailClient, 'unsubscribe'>,
  target: UnsubscribeTarget,
) {
  const key = unsubscribeKey(target)
  const previous = cache.client.getQueryData<UnsubscribeRequest>(key)
  if (previous?.state === 'pending' || previous?.state === 'accepted') return
  cache.client.setQueryData<UnsubscribeRequest>(key, { state: 'pending' })
  const query = cache.client.getQueryCache().find({ queryKey: key, exact: true })
  const sender = target.sender || target.host
  const activity = {
    accountId: target.accountId,
    subject: target.subject || sender,
    text: `Unsubscribing from ${sender}…`,
    detail: 'Waiting for the mailing list to accept your request.',
  }
  const retryEntry = cache.activity.getSnapshot().find((entry) => entry.id === previous?.activityId)
  const activityId = retryEntry?.id ?? cache.activity.start(activity)
  if (retryEntry) cache.activity.finish(activityId, { ...activity, state: 'pending' })
  cache.client.setQueryData<UnsubscribeRequest>(key, { state: 'pending', activityId })
  // Disconnect removes this query. A later completion must not recreate it or
  // overwrite a different request that was started after reconnecting.
  const publish = (state: UnsubscribeState) => {
    if (cache.client.getQueryCache().find({ queryKey: key, exact: true }) === query)
      cache.client.setQueryData<UnsubscribeRequest>(key, { state, activityId })
  }
  try {
    await gmail.unsubscribe(target.accountId, target.emailId, target.host)
    publish('accepted')
    cache.activity.finish(activityId, {
      state: 'success',
      text: `Unsubscribe request sent to ${sender}.`,
      detail:
        'The mailing list accepted your request. It may take a few days to stop sending emails.',
    })
  } catch {
    publish('error')
    cache.activity.finish(activityId, {
      state: 'error',
      text: `Couldn’t unsubscribe from ${sender}.`,
      detail: 'The mailing list didn’t confirm your request. You can try Unsubscribe again.',
    })
  }
}
