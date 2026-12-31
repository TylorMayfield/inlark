import type { NativeBody, NativeMessage } from '../contracts'
import { findDay, readDay, type Day } from './dates'
import { answerText, structuredData, typeOf } from './text'

export type BillAnswer = {
  kind: 'bill'
  /** As the sender wrote it, such as $84.20. */
  amount: string
  value: number
  due?: Day
  /** Automatic bills are paid without the person doing anything. */
  state: 'due' | 'automatic' | 'paid'
}

const hint =
  /\b(?:bill|invoice|statement|payment|balance|amount due|auto-?pay|direct debit|renew(?:al|s|ing)?|subscription|premium|rent)\b/i
const paidWording =
  /\bpayment (?:was |has been )?(?:received|confirmation|confirmed|successful|processed|complete)\b|\breceipt\b|\b(?:thanks|thank you) for (?:your|the) payment\b|\b(?:has been|was|is|been) paid\b|\bwe(?:['’]ve| have)? received your payment\b/i

/** Whether a subject reads like a bill, or like one being paid. The email itself decides. */
export const mayHaveBill = ({ subject }: Pick<NativeMessage, 'subject'>) =>
  !/^\s*(?:\[|(?:re|fwd?|aw|wg):)/i.test(subject ?? '') &&
  (hint.test(subject ?? '') || paidWording.test(subject ?? ''))

const sign = String.raw`(?:(?:US|CA|AU|NZ|HK|C|A)?\$|[£€¥₹])`
const code = String.raw`(?:USD|EUR|GBP|CAD|AUD|NZD|CHF|SEK|NOK|DKK|JPY|INR)`
const number = String.raw`\d{1,3}(?:[,. ]\d{3})*(?:[.,]\d{2})?(?![\d,.]*\d)|\d+(?:[.,]\d{2})?(?![\d,.]*\d)`
const money = new RegExp(
  String.raw`(?:${sign}|\b${code}) ?(?:${number})(?: ?${code}\b)?|(?<![\d.,])(?:${number}) ?(?:[€£]|${code}\b|kr\b)`,
)

export function moneyValue(amount: string): number {
  const digits = amount.replace(/[^\d.,]/g, '')
  const cents = /[.,](\d{2})$/.exec(digits)
  const whole = (cents ? digits.slice(0, -3) : digits).replace(/[.,]/g, '')
  return Number(whole) + (cents ? Number(cents[1]) / 100 : 0)
}

type Amount = { amount: string; value: number }
const joining =
  /\b(?:is|of|on|by|for|the|this|your|month|total|now|usd|eur|gbp|before|bill|invoice)\b/gi
/** The amount a label introduces, when nothing but a date and joining words come between. */
function amountAfter(text: string, received: Day): Amount | undefined {
  const match = money.exec(text)
  if (!match) return undefined
  let between = text.slice(0, match.index)
  const date = findDay(between, received)
  if (date) between = date.before + between.slice(date.index + date.length)
  if (/[^\s:.,|*()\-–—]/.test(between.replace(joining, ''))) return undefined
  const amount = match[0].replace(/\s+/g, ' ').trim()
  return { amount, value: moneyValue(amount) }
}

// The plainest wording first: a statement can also show its last balance and the least to pay.
const dueLabels = [
  /(?<!minimum |min\.? |past |previous )\b(?:total |full )?(?:amount|balance|payment) (?:now )?due\b|(?<!past )\btotal due\b|\bamount (?:payable|owed|to pay)\b|\btotal (?:payable|to pay)\b|\byou owe\b|\bplease pay\b/gi,
  /\b(?:new|statement|outstanding|current) balance\b/gi,
  /(?<!sub ?)\b(?:invoice |bill |grand )?total\b(?! (?:due|payable|to pay))|\b(?:invoice |bill |payment )?amount\b(?! (?:due|payable|owed|to pay|paid))|\byour (?:.{0,20} )?(?:bill|invoice|statement|payment) (?:is|of|for)\b|\bpayment of\b|\b(?:charge|debit|collect)\b(?: you\b)?/gi,
]
const paidLabels = [
  /\b(?:amount|total) paid\b|\bpayment (?:amount|of|received|total)\b|\byou paid\b/gi,
  /(?<!sub ?)\b(?:grand )?total\b|\bamount\b/gi,
]

function labelled(text: string, labels: RegExp[], received: Day): Amount | undefined {
  for (const label of labels) {
    const found = new Map<number, Amount>()
    for (const match of text.matchAll(label)) {
      const end = match.index + match[0].length
      const amount = amountAfter(text.slice(end, end + 70), received)
      if (amount) found.set(amount.value, amount)
    }
    if (found.size === 1) return [...found.values()][0]
    // Two different amounts under the same words: better to show neither.
    if (found.size > 1) return undefined
  }
  return undefined
}
const followed = new RegExp(
  `(${money.source})` +
    String.raw`\s+(?:is |was |will be |payment )?(?:now )?(?:due|payable|charged|debited|collected|(?:is )?scheduled)\b`,
  'gi',
)
function amountDue(text: string, received: Day): Amount | undefined {
  const first = labelled(text, dueLabels, received)
  if (first) return first
  const values = new Map(
    [...text.matchAll(followed)].map(([, amount]) => [moneyValue(amount!), amount!.trim()]),
  )
  if (values.size !== 1) return undefined
  const [[value, amount]] = [...values] as [[number, string]]
  return { amount, value }
}

const dueWording =
  /(?<!past |over)\bdue\b(?: date\b)?|\bpay(?:able|ment due)? (?:by|before|on)\b|\b(?:will|to) be (?:automatically )?(?:charged|debited|collected|taken|paid)\b|\bwe(?:['’]ll| will) (?:automatically )?(?:charge|debit|collect|take)\b|\bpayment date\b|\b(?:payment|autopay|auto-pay) (?:is )?scheduled\b|\brenews?\b/gi
function dueDay(text: string, received: Day): Day | undefined {
  const days = new Set<Day>()
  for (const match of text.matchAll(dueWording)) {
    const after = text.slice(
      match.index + match[0].length,
      match.index + match[0].length + (/due/i.test(match[0]) ? 50 : 80),
    )
    const found = findDay(after, received)
    if (!found) continue
    // A weekday alone, or a date that belongs to another label, is not a due date.
    if (
      /[.!?]\s|\b(?:statement|issued?|invoice date|bill date|period|from|since|after|dated)\b/i.test(
        found.before,
      ) ||
      !/\d|today|tomorrow/i.test(after.slice(found.index, found.index + found.length))
    )
      continue
    days.add(found.day)
  }
  return days.size === 1 ? [...days][0] : undefined
}

const automatic =
  /\b(?:will|to) be (?:automatically )?(?:charged|debited|collected|taken)\b|\bwe(?:['’]ll| will) (?:automatically )?(?:charge|debit|collect|take)\b|\b(?:auto-?pay|automatic payments?) (?:is |are )?(?:on|active|enabled|scheduled|turned on|set up)\b|\b(?:you['’]re|you are) enrolled in auto-?pay\b|\b(?:nothing|no action) (?:you )?(?:need(?:s|ed)? to do|(?:is )?(?:needed|required))\b|\bpaid automatically\b/i
const notAutomatic = /\bnot (?:currently )?enrolled\b|\bauto-?pay is (?:off|not)\b/i

function stated(message: NativeBody, received: Day): BillAnswer | undefined {
  for (const item of structuredData(message)) {
    if (typeOf(item) !== 'Invoice') continue
    const total = (item.totalPaymentDue ?? {}) as Record<string, unknown>
    const value = Number(total.price ?? total.value)
    const currency = String(total.priceCurrency ?? total.currency ?? '')
    const date = item.paymentDueDate ?? item.paymentDue
    const due = typeof date === 'string' ? readDay(date, received)?.day : undefined
    if (!(value > 0) || !/^[A-Z]{3}$/.test(currency) || !due) continue
    const status = String(item.paymentStatus ?? '')
    return {
      kind: 'bill',
      amount: value.toLocaleString([], { style: 'currency', currency }),
      value,
      due,
      state: /Complete/i.test(status)
        ? 'paid'
        : /Automatically/i.test(status)
          ? 'automatic'
          : 'due',
    }
  }
  return undefined
}

/**
 * What an email asks to be paid, and by when. A bill needs one clear amount and one clear date;
 * with any doubt it stays an ordinary email.
 */
export function readBill(message: NativeBody, received: Day): BillAnswer | undefined {
  if (!mayHaveBill(message)) return undefined
  const facts = stated(message, received)
  if (facts) return facts
  const subject = message.subject ?? ''
  const text = `${subject}\n${answerText(message)}`
  if (paidWording.test(subject)) {
    const paid = labelled(text, paidLabels, received)
    return paid && paid.value > 0 ? { kind: 'bill', ...paid, state: 'paid' } : undefined
  }
  const amount = amountDue(text, received)
  const due = amount && dueDay(text, received)
  if (!amount || !due || amount.value <= 0) return undefined
  return {
    kind: 'bill',
    ...amount,
    due,
    state: automatic.test(text) && !notAutomatic.test(text) ? 'automatic' : 'due',
  }
}
