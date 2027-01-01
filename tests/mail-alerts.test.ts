import { describe, expect, it } from 'vitest'
import {
  AlertMemory,
  alertReasons,
  describeAlert,
  groupAlerts,
  isReply,
} from '../apps/desktop/src/renderer/src/native-mail/alerts/alerts'
import { withAccount } from '../apps/desktop/src/renderer/src/native-mail/combined-ids'
import type { NativeMessage } from '../apps/desktop/src/renderer/src/native-mail/contracts'
import type { SenderRule } from '../apps/desktop/src/renderer/src/smart-inbox'

const now = Date.parse('2026-12-27T12:00:00Z')
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString()
const mail = (props: Partial<NativeMessage> = {}): NativeMessage => ({
  id: 'm',
  threadId: 't',
  from: [{ name: 'Maya Lin', email: 'maya@example.test' }],
  receivedAt: ago(1),
  keywords: {},
  hasAttachment: false,
  smartCategory: 'people',
  ...props,
})
const service = (subject: string, props: Partial<NativeMessage> = {}) =>
  mail({
    from: [{ email: 'noreply@shop.test' }],
    smartCategory: 'notifications',
    subject,
    ...props,
  })
const why = (message: NativeMessage, rules: [string, SenderRule][] = []) =>
  alertReasons(message, { rules: new Map(rules), now }, ['Me@self.test'])

describe('which mail may alert', () => {
  it('takes people, codes and failed payments, and leaves other automated mail alone', () => {
    expect(why(mail())).toEqual(['person'])
    expect(why(service('Your verification code is 123456'))).toEqual(['code'])
    expect(why(service('Your payment failed'))).toEqual(['payment'])
    for (const subject of [
      'Your order has shipped',
      'Payment received',
      'Your trial expires in 3 days',
      '[acme/shop] Fix payment failed page',
    ])
      expect(why(service(subject))).toEqual([])
  })

  it('never alerts for newsletters, whatever they say', () => {
    const newsletter = { smartCategory: 'newsletters' as const }
    expect(why(mail(newsletter))).toEqual([])
    expect(why(service('Why your payment failed', newsletter))).toEqual([])
    expect(why(mail(), [['maya@example.test', { category: 'newsletters' }]])).toEqual([])
    // Sent the way newsletters are, but still a code.
    expect(why(service('Your login code', newsletter))).toEqual(['code'])
  })

  it('skips read mail, the user’s own mail, muted senders and old codes', () => {
    expect(why(mail({ keywords: { $seen: true } }))).toEqual([])
    expect(why(mail({ sent: true }))).toEqual([])
    expect(why(mail({ from: [{ email: 'me@self.test' }] }))).toEqual([])
    expect(why(mail(), [['maya@example.test', { priority: false }]])).toEqual([])
    expect(why(service('Your login code', { receivedAt: ago(20) }))).toEqual([])
  })

  it('calls it a reply only when the user wrote before it', () => {
    const conversation = (sent: boolean, minutes: number) => ({
      truncated: false,
      messages: [mail({ id: 'a', sent, receivedAt: ago(minutes) }), mail()],
    })
    expect(isReply(mail(), conversation(true, 60))).toBe(true)
    expect(isReply(mail(), conversation(false, 60))).toBe(false)
    expect(isReply(mail(), conversation(true, 0))).toBe(false)
  })
})

describe('telling each email once', () => {
  it('ignores mail from before the app started, and repeats', () => {
    const memory = new AlertMemory(now - 5 * 60_000)
    const fresh = mail({ id: 'new' })
    const inbox = [fresh, mail({ id: 'old', receivedAt: ago(10) })]
    expect(memory.take(inbox, 'a')).toEqual([fresh])
    expect(memory.take(inbox, 'a')).toEqual([])
    memory.retry(fresh, 'a')
    expect(memory.take(inbox, 'a')).toEqual([fresh])
  })

  it('knows the same email after a second account joins', () => {
    const memory = new AlertMemory(now - 5 * 60_000)
    memory.take([mail({ id: '1' })], 'home')
    const joined = [mail({ id: withAccount('home', '1') }), mail({ id: withAccount('work', '1') })]
    expect(memory.take(joined, 'gmail:all')).toEqual([joined[1]])
  })
})

describe('what an alert says', () => {
  it('names the sender, and shows the reply or the subject', () => {
    expect(describeAlert(mail({ subject: 'Lunch' }), 'reply', 'me@self.test', 'One works')).toEqual(
      {
        id: 'm',
        kind: 'reply',
        account: 'me@self.test',
        title: 'Maya Lin replied',
        text: 'One works',
      },
    )
    expect(describeAlert(service('Your code'), 'code', '', '482913')).toMatchObject({
      title: '482913 is your code',
      text: 'From noreply@shop.test',
    })
    expect(describeAlert(mail({ subject: null }), 'reply').text).toBe('No subject')
  })

  it('turns many at once into one', () => {
    const alerts = ['A', 'B', 'C', 'D', 'E'].map((name) =>
      describeAlert(mail({ from: [{ name, email: 'x@y.test' }] }), 'reply'),
    )
    expect(groupAlerts(alerts.slice(0, 3))).toHaveLength(3)
    expect(groupAlerts(alerts)).toEqual([
      {
        id: '',
        kind: 'several',
        account: '',
        title: '5 emails need you',
        text: 'A replied, B replied, C replied and 2 more',
      },
    ])
  })
})
