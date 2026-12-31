import type { NativeBody, NativeMessage } from '../contracts'
import { daysBetween, findDay, readDay, type Day } from './dates'
import { answerText, structuredData, typeOf } from './text'

export type ParcelStatus =
  'ordered' | 'shipped' | 'out' | 'ready' | 'delivered' | 'delayed' | 'problem'
export type ParcelAnswer = {
  kind: 'parcel'
  status: ParcelStatus
  /** The carrier's number, or the shop's order number when that is all there is. */
  tracking?: string
  order?: string
  expected?: Day
  /** The day is the last of several it could arrive on. */
  by?: boolean
}

const thing = String.raw`(?:order|package|parcel|shipment|delivery|item|items)`
// In the order they are tried: a subject such as “delivery attempted” also mentions a delivery.
const statuses: [ParcelStatus, RegExp][] = [
  [
    'problem',
    new RegExp(
      String.raw`\bdelivery (?:was )?(?:attempt(?:ed)?|problem|issue|failed|unsuccessful|exception)\b|\b(?:could not|couldn['’]t|unable to|failed to|missed) (?:be )?(?:your )?deliver(?:ed|y)?\b|\breturn(?:ed|ing) to (?:the )?sender\b|\bundeliverable\b|\bnot delivered\b`,
      'i',
    ),
  ],
  [
    'delayed',
    new RegExp(
      String.raw`\b${thing}\b.{0,40}\b(?:delayed|running late)\b|^\W*delayed\b|\bdelay(?:ed)? (?:in|to|with|on) your ${thing}\b|\b(?:new|updated|revised) (?:estimated )?(?:delivery|arrival) date\b`,
      'i',
    ),
  ],
  [
    'ready',
    /\bready (?:for|to) (?:pick(?:[- ]?up)?|collect(?:ion)?|be (?:picked up|collected))\b|\b(?:available|waiting) (?:for|at) (?:pick[- ]?up|collection)\b/i,
  ],
  [
    'out',
    /\bout for delivery\b|\barriving today\b|\b(?:will|to) be delivered today\b|\b(?:delivery|arrives|coming) today\b|\bwith your (?:driver|courier)\b/i,
  ],
  [
    'delivered',
    new RegExp(
      String.raw`\b(?:has|have|was|were|been|is|are) (?:been )?(?:successfully )?delivered\b|^\W*delivered\b|\b${thing} delivered\b|\bdelivery (?:complete|completed|confirmation)\b`,
      'i',
    ),
  ],
  [
    'shipped',
    new RegExp(
      String.raw`\b(?:shipped|dispatched|despatched|in transit)\b|\bon (?:its|the|their) way\b|\b(?:shipping|dispatch|shipment) (?:confirmation|notification)\b|\b(?:${thing}|it) (?:is |will be )?(?:arriving|arrives)\b|^\W*arriving\b|\bhas been sent\b`,
      'i',
    ),
  ],
  [
    'ordered',
    /\border (?:confirmation|confirmed|received|placed|acknowledg\w+)\b|\b(?:thanks|thank you) for your (?:order|purchase)\b|^\W*ordered\b|\breceived your order\b/i,
  ],
]
const update = new RegExp(
  String.raw`\b(?:${thing}|tracking) (?:status|update|notification|details)\b|\bupdate (?:on|about|for|to) your ${thing}\b|\btrack(?:ing)? your ${thing}\b|\byour .{0,40}\b${thing}\b`,
  'i',
)
const statusOf = (text: string) => statuses.find(([, wording]) => wording.test(text))?.[0]

/** Whether a subject reads like news of a parcel. The email itself decides. */
export function mayHaveParcel({ subject }: Pick<NativeMessage, 'subject'>): boolean {
  const text = subject ?? ''
  if (/^\s*(?:\[|(?:re|fwd?|aw|wg):)/i.test(text)) return false
  return !!statusOf(text) || update.test(text)
}

const tidy = (value: string) => value.replace(/[\s-]/g, '').toUpperCase()
const carrierNumbers = [
  /\b1Z ?[0-9A-Z]{3} ?[0-9A-Z]{3} ?[0-9A-Z]{2} ?[0-9A-Z]{4} ?[0-9A-Z]{3} ?[0-9A-Z]\b/,
  /\bTBA\d{10,14}\b/,
  /\b9[2-5]\d{2}(?: ?\d{4}){4}(?: ?\d{2})?\b/,
  /\b[A-Z]{2} ?\d{3} ?\d{3} ?\d{3} ?[A-Z]{2}\b/,
]
const labelledTracking =
  /\b(?:tracking|consignment|shipment|parcel|waybill)\s*(?:number|no\.?|id|code|reference|#)?\s*(?:is\s*)?[:#]?\s*((?=[A-Z0-9 -]*\d{4})[A-Z0-9][A-Z0-9-]{7,33})\b/i
const labelledOrder =
  /\b(?:order|bestellung)\s*(?:number|no\.?|id|ref(?:erence)?|nr\.?)?\s*(?:is\s*)?[:#]*\s*#?((?=[A-Z-]*\d[A-Z0-9-]*\d)[A-Z0-9][A-Z0-9-]{2,29})\b/i

function identifiers(text: string): Pick<ParcelAnswer, 'tracking' | 'order'> {
  const carrier = carrierNumbers.map((pattern) => pattern.exec(text)?.[0]).find(Boolean)
  const tracking = carrier ?? labelledTracking.exec(text)?.[1]
  const order = labelledOrder.exec(text)?.[1]
  return {
    ...(tracking ? { tracking: tidy(tracking) } : {}),
    ...(order ? { order: tidy(order) } : {}),
  }
}

const arrival =
  /\b(?:arriv(?:es|ing|al)|(?:estimated|expected|scheduled|new|updated|revised) (?:delivery|arrival)|delivery (?:date|by|on|window)|deliver(?:ed)? (?:by|on)|expected (?:by|on)|get it by)\b/gi
/** The day it should arrive. Between two days, the later one is the one to count on. */
function expectedDay(text: string, received: Day): Pick<ParcelAnswer, 'expected' | 'by'> {
  for (const label of text.matchAll(arrival)) {
    const after = text.slice(label.index + label[0].length, label.index + label[0].length + 60)
    const found = findDay(after, received)
    // “Arriving at our depot. Ordered Jan 2” is about something else.
    if (!found || /[.!?]\s|\b(?:order|placed|shipped)/i.test(found.before)) continue
    const away = daysBetween(received, found.day)
    if (away < 0 || away > 120) continue
    const rest = after.slice(found.index + found.length)
    const range = /^\s*(?:-|–|—|to|and)\s*/i.exec(rest)
    const second = range && rest.slice(range[0].length)
    const end =
      second &&
      (readDay(second, received)?.day ??
        // “Jan 4 – 6”
        (/^\d{1,2}\b/.test(second)
          ? readDay(
              `${found.day.slice(0, 8)}${second.match(/^\d+/)![0].padStart(2, '0')}`,
              received,
            )?.day
          : undefined))
    if (end && end > found.day) return { expected: end, by: true }
    return { expected: found.day, ...(/\bby\b/i.test(label[0] + found.before) ? { by: true } : {}) }
  }
  return {}
}

const orderStatuses: Record<string, ParcelStatus> = {
  OrderDelivered: 'delivered',
  OrderInTransit: 'shipped',
  OrderPickupAvailable: 'ready',
  OrderProblem: 'problem',
}
/** What the sender states for mail apps, where it does. */
function stated(message: NativeBody, received: Day) {
  const result: Partial<ParcelAnswer> = {}
  for (const item of structuredData(message)) {
    const type = typeOf(item)
    if (type === 'ParcelDelivery') {
      if (typeof item.trackingNumber === 'string' && item.trackingNumber.trim())
        result.tracking ??= tidy(item.trackingNumber)
      const until = item.expectedArrivalUntil ?? item.expectedArrivalFrom
      const day = typeof until === 'string' ? readDay(until, received)?.day : undefined
      if (day) result.expected ??= day
    }
    if (type === 'Order' || type === 'ParcelDelivery') {
      if (typeof item.orderNumber === 'string' && item.orderNumber.trim())
        result.order ??= tidy(item.orderNumber)
      const status = String(item.orderStatus ?? '').replace(/^.*[/#]/, '')
      if (orderStatuses[status]) result.status ??= orderStatuses[status]
    }
  }
  return result
}

/**
 * What an email says about one parcel. It needs both a clear status and a number to follow it by,
 * so mail that only mentions a delivery stays an ordinary email.
 */
export function readParcel(message: NativeBody, received: Day): ParcelAnswer | undefined {
  if (!mayHaveParcel(message)) return undefined
  const subject = message.subject ?? ''
  const text = answerText(message)
  const facts = stated(message, received)
  // Trackers list every step, so further text counts only while it names a single status.
  const opening = text.slice(0, 600)
  const mentioned = statuses.filter(([, wording]) =>
    opening.split('\n').some((line) => wording.test(line)),
  )
  const status =
    statusOf(subject) ?? facts.status ?? (mentioned.length === 1 ? mentioned[0]![0] : undefined)
  if (!status) return undefined
  const ids = { ...identifiers(`${subject}\n${text}`), ...pick(facts) }
  if (!ids.tracking && !ids.order) return undefined
  const arriving = ['ordered', 'shipped', 'delayed'].includes(status)
  const expected = !arriving
    ? {}
    : facts.expected
      ? { expected: facts.expected }
      : expectedDay(`${subject}\n${text}`, received)
  return { kind: 'parcel', status, ...ids, ...expected }
}
const pick = ({ tracking, order }: Partial<ParcelAnswer>) => ({
  ...(tracking ? { tracking } : {}),
  ...(order ? { order } : {}),
})
