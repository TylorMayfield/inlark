import { useEffect, useEffectEvent } from 'react'
import { nativeMailKeys } from '../../native-mail-cache'
import type { SenderRule } from '../../smart-inbox'
import { signInCode } from '../answers/sign-in-code'
import { accountOf } from '../combined-ids'
import type { NativeAccount, NativeGmailClient, NativeMessage } from '../contracts'
import { messageSnippet } from '../formatting'
import { useNativeMailCache, useNativeMailServices } from '../runtime'
import { alertReasons, describeAlert, groupAlerts, isReply, type MailAlert } from './alerts'

/** Tells the user about new mail that matters, as the inbox brings it in. */
export function useMailAlerts({
  enabled,
  on,
  accountId,
  members,
  rules,
  inbox,
  gmail,
  open,
  mention,
  settled,
}: {
  enabled: boolean
  /** Mail that arrives while alerts are off still counts as looked at. */
  on: boolean
  accountId: string
  members: readonly NativeAccount[]
  rules: ReadonlyMap<string, SenderRule>
  inbox: readonly NativeMessage[] | undefined
  gmail: Pick<NativeGmailClient, 'conversation' | 'message'>
  /** Opens an email from its alert, or the inbox when the alert was about several. */
  open: (id: string) => void
  /** Shows it inside inlark. `focused` is for someone already using it, whom the system wouldn’t tell. */
  mention: (alert: MailAlert, focused: boolean) => void
  /** These emails no longer need an alert, because they were read. */
  settled: (ids: string[]) => void
}) {
  const cache = useNativeMailCache()
  const { alerts } = useNativeMailServices()

  async function alertFor(message: NativeMessage): Promise<MailAlert | undefined> {
    const reasons = alertReasons(
      message,
      { rules, now: Date.now() },
      members.map(({ name }) => name),
    )
    if (!reasons.length) return undefined
    const account =
      members.length > 1 ? members.find(({ id }) => id === accountOf(message.id))?.name : undefined
    // Reading an email this way doesn’t mark it as read.
    const readBody = () =>
      cache.client.ensureQueryData({
        queryKey: nativeMailKeys.message('gmail', accountId, message.id),
        queryFn: () => gmail.message(accountId, message.id),
      })
    if (reasons.includes('code')) {
      const code = signInCode(await readBody())
      if (code) return describeAlert(message, 'code', account, code)
    }
    if (reasons.includes('payment')) return describeAlert(message, 'payment', account)
    if (!reasons.includes('person')) return undefined
    const conversation = await cache.client.ensureQueryData({
      queryKey: nativeMailKeys.conversation(accountId, message.id),
      queryFn: () => gmail.conversation(accountId, message.id),
    })
    if (!isReply(message, conversation)) return undefined
    const body = await readBody().catch(() => undefined)
    return describeAlert(message, 'reply', account, body && messageSnippet(body))
  }

  const look = useEffectEvent(async (messages: readonly NativeMessage[]) => {
    const fresh = cache.alerted.take(messages, accountId)
    if (!on || !fresh.length) return
    const found = await Promise.all(
      fresh.map((message) =>
        alertFor(message).catch(() => {
          cache.alerted.retry(message, accountId)
          return undefined
        }),
      ),
    )
    const ready = groupAlerts(found.filter((alert) => alert !== undefined))
    for (const alert of ready) {
      const focused = document.hasFocus()
      mention(alert, focused)
      // The inbox has the same mail, so nothing is lost when the system refuses.
      if (!focused) void alerts?.show(alert).catch(() => {})
    }
  })
  useEffect(() => {
    if (enabled && inbox) void look(inbox)
  }, [enabled, inbox])

  const wereRead = useEffectEvent(settled)
  useEffect(() => {
    const read = inbox?.filter(({ keywords }) => keywords?.$seen).map(({ id }) => id)
    if (read?.length) wereRead(read)
  }, [inbox])

  const opened = useEffectEvent(open)
  useEffect(() => {
    if (!enabled || !alerts) return
    let listening = true
    void alerts
      .listen((id) => {
        if (listening) opened(id)
      })
      .catch(() => {})
    return () => {
      listening = false
    }
  }, [enabled, alerts])
}
