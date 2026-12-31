import { describe, expect, it } from 'vitest'
import type { NativeBody } from '../apps/desktop/src/renderer/src/native-mail/contracts'
import {
  billNeedsYou,
  currentAnswers,
  describeAnswer,
  parcelNeedsYou,
  parcels,
  readAnswer,
  type Answer,
} from '../apps/desktop/src/renderer/src/native-mail/answers/answers'
import { moneyValue } from '../apps/desktop/src/renderer/src/native-mail/answers/bills'
import { readDay } from '../apps/desktop/src/renderer/src/native-mail/answers/dates'
import { withAnswers } from '../apps/desktop/src/renderer/src/native-mail/answers/useAnswers'

// Local times, because due and delivery dates are days on the person's calendar.
const at = (day: number, hour = 12) => new Date(2026, 11, day, hour).toISOString()
const now = new Date(2026, 11, 31, 12).getTime()
let count = 0
const mail = (subject: string, textBody?: string, props: Partial<NativeBody> = {}): NativeBody => {
  const id = props.id ?? `m${++count}`
  return {
    id,
    threadId: id,
    from: [{ email: 'orders@shop.test' }],
    receivedAt: at(31, 9),
    keywords: {},
    hasAttachment: false,
    subject,
    textBody,
    ...props,
  }
}
const say = (message: NativeBody) => {
  const answer = readAnswer(message)
  if (!answer || answer.kind === 'code') return answer?.code
  const line = describeAnswer(answer, Date.parse(message.receivedAt!), now)
  return line && [line.lead, line.text].filter(Boolean).join(' ')
}
const answersOf = (messages: NativeBody[]) =>
  currentAnswers(
    messages,
    new Map(
      messages.flatMap((message) => {
        const answer = readAnswer(message)
        return answer ? [[message.id, answer] as [string, Answer]] : []
      }),
    ),
    now,
  )

describe('dates in emails', () => {
  it.each([
    ['January 5, 2027', '2027-01-05'],
    ['Jan 5', '2027-01-05'],
    ['Tuesday, January 5th', '2027-01-05'],
    ['5 January', '2027-01-05'],
    ['2027-01-05', '2027-01-05'],
    ['2027-01-05T18:00:00-05:00', '2027-01-05'],
    ['01/05/2027', '2027-01-05'],
    ['25/01/2027', '2027-01-25'],
    ['05.01.2027', '2027-01-05'],
    ['tomorrow', '2027-01-01'],
    ['Saturday', '2027-01-02'],
    ['Dec 20', '2026-12-20'],
  ])('reads “%s”', (text, day) => {
    expect(readDay(text, '2026-12-31', true)?.day).toBe(day)
  })
  it.each(['February 30', 'soon', '13/13/2027', 'Mayor 5', '1234'])('leaves “%s” alone', (text) => {
    expect(readDay(text, '2026-12-31', true)).toBeUndefined()
  })
})

describe('parcels', () => {
  it.each([
    [
      'Your order has shipped',
      'Order number: AB-10442\nTracking number: 1Z999AA10123456784\nEstimated delivery: Monday, January 4',
      'Arrives Jan 4',
    ],
    [
      'Shipped: “Ceramic lamp”',
      'Order # 111-2223334-5556667\nArriving tomorrow',
      'Arrives tomorrow',
    ],
    [
      'Your package is on its way',
      'Order #10442\nEstimated delivery\nJan 4 - Jan 6',
      'Arrives by Jan 6',
    ],
    ['Your package is on its way', 'Order #10442\nArrives January 4-6', 'Arrives by Jan 6'],
    ['Out for delivery: your order', 'Order #10442', 'Out for delivery today'],
    [
      'Your package was delivered',
      'Tracking number 9400 1000 0000 0000 0000 00',
      'Delivered today',
    ],
    ['Delivery attempted', 'Tracking number: 123456789012', 'Delivery problem'],
    ['Your order is delayed', 'Order #10442. New delivery date: Jan 8', 'Delayed, arrives Jan 8'],
    ['Your order is ready for pickup', 'Order #10442', 'Ready to collect'],
    ['Your order has shipped', 'Order #10442', 'On its way'],
  ])('reads “%s”', (subject, text, line) => {
    expect(say(mail(subject, text))).toBe(line)
  })

  it.each([
    // Nothing to follow it by.
    ['Your package was delivered', 'Enjoy!'],
    ['Free delivery today', 'Shop now and save 50%.'],
    ['Your report has been delivered', 'Open it in the app.'],
    ['Re: has the order shipped?', 'Order #10442 went out today.'],
    ['[shop/api] Order shipped event fires twice', 'Order #10442'],
    // Every step is listed, so the text names no single one.
    ['Update on your order', 'Order #10442\nOrdered\nShipped\nOut for delivery\nDelivered'],
  ])('leaves “%s” as an ordinary email', (subject, text) => {
    expect(say(mail(subject, text))).toBeUndefined()
  })

  it('reads what a sender states for mail apps', () => {
    const facts = {
      '@type': 'ParcelDelivery',
      trackingNumber: 'ZX 1234 5678',
      expectedArrivalUntil: '2027-01-03T20:00:00-05:00',
      partOfOrder: { '@type': 'Order', orderNumber: '10442' },
    }
    const message = mail('Your order has shipped', undefined, {
      htmlBody: `<script type="application/ld+json">${JSON.stringify(facts)}</script><p>Thanks!</p>`,
    })
    expect(readAnswer(message)).toMatchObject({ tracking: 'ZX12345678', order: '10442' })
    expect(say(message)).toBe('Arrives Jan 3')
  })

  it('makes one parcel of the shop’s and the carrier’s emails', () => {
    const carrier = { from: [{ email: 'track@carrier.test' }] }
    const messages = [
      mail('Order confirmed', 'Order #10442', { id: 'ordered', receivedAt: at(28) }),
      mail('Your order has shipped', 'Order #10442\nTracking number: 1Z999AA10123456784', {
        id: 'shipped',
        receivedAt: at(29),
      }),
      mail('Your package is out for delivery', 'Tracking number: 1Z999AA10123456784', {
        ...carrier,
        id: 'out',
        receivedAt: at(31, 8),
      }),
      mail('Your order has shipped', 'Order #20001', { id: 'other', receivedAt: at(30) }),
    ]
    const found = parcels(messages, answersOf(messages))
    expect(
      found.map(({ messages: group, news }) => [news.status, group.map(({ id }) => id)]),
    ).toEqual([
      ['out', ['out', 'shipped', 'ordered']],
      ['shipped', ['other']],
    ])
  })

  it('keeps two shops’ equal order numbers and two boxes of one order apart', () => {
    const messages = [
      mail('Your order has shipped', 'Order #10442\nTracking number: 1Z999AA10123456784'),
      mail('Your order has shipped', 'Order #10442\nTracking number: 1Z999AA10123456785'),
      mail('Your order has shipped', 'Order #10442', { from: [{ email: 'a@other.test' }] }),
    ]
    expect(parcels(messages, answersOf(messages))).toHaveLength(3)
  })

  it('never takes a parcel back a step when the shop’s email is late', () => {
    const messages = [
      mail('Your order was delivered', 'Order #10442', { receivedAt: at(31, 9) }),
      mail('Your order has shipped', 'Order #10442', { receivedAt: at(31, 10) }),
    ]
    expect(parcels(messages, answersOf(messages))[0]?.news.status).toBe('delivered')
  })

  it('does not treat an order that hasn’t shipped as a parcel', () => {
    const messages = [mail('Order confirmed', 'Order #10442')]
    expect(parcels(messages, answersOf(messages))).toEqual([])
  })

  it('needs the person only on the day it matters', () => {
    const hours = (value: number) => now - value * 3_600_000
    expect(parcelNeedsYou('out', hours(3), now)).toBe(true)
    expect(parcelNeedsYou('out', hours(30), now)).toBe(false)
    expect(parcelNeedsYou('delivered', hours(5), now)).toBe(true)
    expect(parcelNeedsYou('delivered', hours(25), now)).toBe(false)
    expect(parcelNeedsYou('shipped', hours(1), now)).toBe(false)
    expect(parcelNeedsYou('problem', hours(48), now)).toBe(true)
  })
})

describe('bills', () => {
  it.each([
    [
      'Your January bill is ready',
      'Amount due: $84.20\nDue date: January 5, 2027',
      '$84.20 due Jan 5',
    ],
    ['Your bill is ready', 'Your total amount due by Jan 5 is $84.20.', '$84.20 due Jan 5'],
    [
      'Invoice 1042',
      'Invoice total: €1.204,10\nPlease pay by 12 January 2027',
      '€1.204,10 due Jan 12',
    ],
    [
      'Your credit card statement',
      'Statement balance $1,204.10\nMinimum payment due $35.00\nPayment due date Jan 9',
      '$1,204.10 due Jan 9',
    ],
    ['Payment reminder', '$84.20 is due tomorrow', '$84.20 due tomorrow'],
    [
      'Your upcoming payment',
      'We will charge $12.00 to your card on January 8.',
      '$12.00 on Jan 8, automatic',
    ],
    [
      'Your bill is ready',
      'Amount due $84.20\nAutoPay is scheduled for Jan 5',
      '$84.20 on Jan 5, automatic',
    ],
    ['Payment received', 'Amount paid: $84.20', '$84.20 paid'],
  ])('reads “%s”: %s', (subject, text, line) => {
    expect(say(mail(subject, text))).toBe(line)
  })

  it('reads a table in HTML, with label and amount in cells of their own', () => {
    expect(
      say(
        mail('Your bill is ready', undefined, {
          htmlBody:
            '<table><tr><td>Previous balance</td><td>$50.00</td></tr><tr><td>Amount due</td><td><b>$84.20</b></td></tr><tr><td>Due date</td><td>Jan 5, 2027</td></tr></table>',
        }),
      ),
    ).toBe('$84.20 due Jan 5')
  })

  it.each([
    ['Your bill is ready', 'Sign in to see your bill.'],
    ['Your bill is ready', 'Amount due: $84.20'],
    ['Two invoices', 'Amount due: $84.20 by Jan 5\nAmount due: $20.00 by Jan 5'],
    ['Your statement', 'Amount due: $0.00\nDue date: Jan 5'],
    ['Lunch on Friday', 'You owe $12.00, due tomorrow'],
    ['Save on your next invoice software', 'Plans from $9.00 a month. Offer ends Jan 5.'],
  ])('leaves “%s” as an ordinary email: %s', (subject, text) => {
    expect(say(mail(subject, text))).toBeUndefined()
  })

  it('does not take an invitation to use autopay for autopay', () => {
    const answer = readAnswer(
      mail('Your bill is ready', 'Amount due $84.20\nDue Jan 5\nSign up for AutoPay today!'),
    )
    expect(answer).toMatchObject({ state: 'due' })
  })

  it('settles a bill once its payment arrives, and lets a reminder replace it', () => {
    const bill = (id: string, day: number) =>
      mail('Your bill is ready', 'Amount due: $84.20\nDue date: Jan 5', { id, receivedAt: at(day) })
    const reminded = answersOf([bill('first', 20), bill('second', 29)])
    expect([...reminded.keys()]).toEqual(['second'])
    const settled = answersOf([
      bill('bill', 20),
      mail('Payment received', 'Amount paid: $84.20', { id: 'paid', receivedAt: at(30) }),
    ])
    expect(settled.get('bill')).toMatchObject({ state: 'paid' })
  })

  it('needs the person until the due date has passed', () => {
    const bill = { kind: 'bill', amount: '$1.00', value: 1, state: 'due' } as const
    expect(billNeedsYou({ ...bill, due: '2026-12-31' }, now)).toBe(true)
    expect(billNeedsYou({ ...bill, due: '2026-12-30' }, now)).toBe(false)
    expect(billNeedsYou({ ...bill, due: '2027-01-05', state: 'automatic' }, now)).toBe(false)
  })

  it.each([
    ['$1,204.10', 1204.1],
    ['€1.204,10', 1204.1],
    ['£84', 84],
    ['1 204,10 kr', 1204.1],
  ])('counts %s as %d', (text, value) => {
    expect(moneyValue(text)).toBeCloseTo(value)
  })
})

describe('saved answers', () => {
  const code = mail('Your sign-in code', 'Your sign-in code is 482913', { id: 'code' })
  it('reads each email once and remembers when it had nothing to say', () => {
    const plain = mail('Your bill is ready', 'Sign in to see it.', { id: 'plain' })
    const bodies = new Map([code, plain].map((body) => [body.id, body]))
    const saved = withAnswers({}, [code, plain], (id) => bodies.get(id))
    expect(saved).toEqual({ code: { kind: 'code', code: '482913' }, plain: null })
    expect(withAnswers(saved!, [code, plain], (id) => bodies.get(id))).toBeUndefined()
  })
  it('forgets a code when its email leaves the list', () => {
    const bill = mail('Your bill is ready', 'Nothing here', { id: 'bill' })
    const saved = { code: { kind: 'code', code: '482913' } as const }
    expect(withAnswers(saved, [bill], () => bill)).toEqual({ bill: null })
  })
  it('stops offering a code after an hour', () => {
    const old = { ...code, receivedAt: new Date(now - 2 * 3_600_000).toISOString() }
    expect(answersOf([old]).size).toBe(0)
  })
})
