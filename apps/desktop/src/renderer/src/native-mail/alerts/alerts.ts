import type { NativeConversation, NativeMessage } from '../contracts'
import { splitId } from '../combined-ids'
import { mayHaveSignInCode } from '../answers/sign-in-code'
import { smartSender } from '../../smart-inbox'
import { isPaymentProblem, messageCategory, type ImportanceContext } from '../inbox/importance'

export type AlertKind = 'reply' | 'code' | 'payment'
/** What the system shows. `id` is the email a click opens; a summary of several has none. */
export type MailAlert = {
  id: string
  title: string
  account: string
  text: string
  kind: AlertKind | 'several'
  /** The sign-in code, ready to paste. */
  code?: string
}

/** A sign-in code is no use later, such as when the computer wakes up. */
export const codeAge = 15 * 60_000
/** More at once become a single alert. */
const separately = 3

/**
 * Why an email might interrupt someone, going by its row, likeliest first. A `code` still has to be
 * in the email, and a `person` has to be answering (`isReply`). Newsletters never qualify.
 */
export function alertReasons(
  message: NativeMessage,
  { rules, now }: Pick<ImportanceContext, 'rules' | 'now'>,
  ownAddresses: readonly string[],
): ('code' | 'payment' | 'person')[] {
  const sender = smartSender(message)
  if (message.sent || message.keywords?.$seen || message.keywords?.$draft) return []
  if (!sender || ownAddresses.some((own) => own.trim().toLowerCase() === sender)) return []
  const rule = rules.get(sender)
  if (rule?.priority === false || rule?.category === 'newsletters') return []
  const category = messageCategory(message, rule)
  const reasons: ReturnType<typeof alertReasons> = []
  // Some services send codes the way newsletters are sent, but a code is never a newsletter.
  if (mayHaveSignInCode(message) && now - Date.parse(message.receivedAt ?? '') <= codeAge)
    reasons.push('code')
  if (category === 'newsletters') return reasons
  if (isPaymentProblem(message)) reasons.push('payment')
  if (category === 'people') reasons.push('person')
  return reasons
}

/** Whether the user wrote in this conversation before the message came. */
export function isReply(message: NativeMessage, conversation: NativeConversation): boolean {
  const received = Date.parse(message.receivedAt ?? '')
  return conversation.messages.some(
    ({ sent, receivedAt }) => sent && Date.parse(receivedAt ?? '') < received,
  )
}

/**
 * Remembers which emails were already looked at, for as long as the app runs. Mail from before it
 * started is on screen when it opens, so only later mail can alert.
 */
export class AlertMemory {
  private readonly seen = new Set<string>()
  constructor(private readonly since = Date.now()) {}

  /** Ids change when a second account joins, so they are kept without the account's suffix. */
  private key(message: NativeMessage, accountId: string) {
    const { accountId: owner = accountId, id } = splitId(message.id)
    return JSON.stringify([owner, id])
  }
  /** The emails not looked at before, which now count as looked at. */
  take(messages: readonly NativeMessage[], accountId: string): NativeMessage[] {
    return messages.filter((message) => {
      if (!(Date.parse(message.receivedAt ?? '') > this.since)) return false
      const key = this.key(message, accountId)
      if (this.seen.has(key)) return false
      this.seen.add(key)
      return true
    })
  }
  /** Looks at an email again next time, because it couldn’t be checked now. */
  retry(message: NativeMessage, accountId: string) {
    this.seen.delete(this.key(message, accountId))
  }
}

export function describeAlert(
  message: NativeMessage,
  kind: AlertKind,
  /** The account's address, when there are several. */
  account = '',
  /** The code itself, or the first words of a reply. */
  detail = '',
): MailAlert {
  const name = message.from?.[0]?.name?.trim() || smartSender(message)
  const subject = message.subject?.trim() || 'No subject'
  return {
    id: message.id,
    kind,
    ...(kind === 'code' && { code: detail }),
    account,
    title:
      kind === 'reply'
        ? `${name} replied`
        : kind === 'code'
          ? `${detail} is your code`
          : `Payment problem: ${name}`,
    text: kind === 'code' ? `From ${name}` : kind === 'reply' && detail ? detail : subject,
  }
}

/** Several emails at once, such as after the computer wakes up, make one alert. */
export function groupAlerts(alerts: MailAlert[]): MailAlert[] {
  if (alerts.length <= separately) return alerts
  const titles = alerts.slice(0, separately).map(({ title }) => title)
  return [
    {
      id: '',
      kind: 'several',
      account: '',
      title: `${alerts.length} emails need you`,
      text: `${titles.join(', ')} and ${alerts.length - separately} more`,
    },
  ]
}
