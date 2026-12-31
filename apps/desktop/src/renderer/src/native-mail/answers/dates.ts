/** A day on the calendar as `2027-01-05`, whatever the time zone. */
export type Day = string

const names = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const month = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b\.?`
const weekdays = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const weekday = String.raw`(sun|mon|tue|wed|thu|fri|sat)(?:s|nes|rs|ur)?(?:day)?\b\.?`
const day = String.raw`(\d{1,2})(?:st|nd|rd|th)?\b`
const year = String.raw`(?:,?\s+(20\d{2})\b)?`
const start = String.raw`^(?:${weekday},?\s+(?:the\s+)?)?`
const monthFirst = new RegExp(start + month + String.raw`\s+` + day + year, 'i')
const dayFirst = new RegExp(start + day + String.raw`\s+(?:of\s+)?` + month + year, 'i')
const iso = /^(20\d{2})-(\d{2})-(\d{2})(?!\d)/
const numeric = new RegExp(start + String.raw`(\d{1,2})([/.])(\d{1,2})\3((?:20)?\d{2})(?!\d)`, 'i')
const nextWeekday = new RegExp('^' + weekday, 'i')
const relative = /^(today|tonight|tomorrow)\b/i

export function dayOf(date: Date): Day {
  const part = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())}`
}
const dateOf = (value: Day) => {
  const [y, m, d] = value.split('-').map(Number)
  return new Date(y!, m! - 1, d)
}
export function addDays(value: Day, count: number): Day {
  const date = dateOf(value)
  date.setDate(date.getDate() + count)
  return dayOf(date)
}
export const daysBetween = (from: Day, to: Day) =>
  Math.round((dateOf(to).getTime() - dateOf(from).getTime()) / 86_400_000)

function valid(y: number, m: number, d: number): Day | undefined {
  const date = new Date(y, m - 1, d)
  return date.getMonth() === m - 1 && date.getDate() === d ? dayOf(date) : undefined
}
/** Emails often leave out the year. A date is soon after its email, or a little before it. */
function nearYear(m: number, d: number, received: Day): Day | undefined {
  const y = Number(received.slice(0, 4))
  return [y - 1, y, y + 1]
    .map((candidate) => valid(candidate, m, d))
    .find((value) => value !== undefined && daysBetween(received, value) >= -60)
}
const monthNumber = (name: string) => names.indexOf(name.slice(0, 3).toLowerCase()) + 1

/** Whether the person writes 1/5 for January 5. */
function monthComesFirst(): boolean {
  try {
    return (
      new Intl.DateTimeFormat()
        .formatToParts(new Date())
        .find(({ type }) => type === 'month' || type === 'day')?.type === 'month'
    )
  } catch {
    return true
  }
}

/** Reads the date a text starts with. Relative words count from the day the email arrived. */
export function readDay(
  text: string,
  received: Day,
  monthLeads = monthComesFirst(),
): { day: Day; length: number } | undefined {
  const found = (value: Day | undefined, match: RegExpExecArray) =>
    value === undefined ? undefined : { day: value, length: match[0].length }
  let match = relative.exec(text)
  if (match) return found(addDays(received, /^tomorrow/i.test(match[0]) ? 1 : 0), match)
  match = iso.exec(text)
  if (match) return found(valid(Number(match[1]), Number(match[2]), Number(match[3])), match)
  match = monthFirst.exec(text)
  if (match) {
    const [m, d] = [monthNumber(match[2]!), Number(match[3])]
    return found(match[4] ? valid(Number(match[4]), m, d) : nearYear(m, d, received), match)
  }
  match = dayFirst.exec(text)
  if (match) {
    const [m, d] = [monthNumber(match[3]!), Number(match[2])]
    return found(match[4] ? valid(Number(match[4]), m, d) : nearYear(m, d, received), match)
  }
  match = numeric.exec(text)
  if (match) {
    const [a, b] = [Number(match[2]), Number(match[4])]
    const y = Number(match[5]!.length === 2 ? '20' + match[5] : match[5])
    // Dots are only used day first. Otherwise a part over 12 can only be the day.
    const leads = match[3] === '.' ? false : a > 12 ? false : b > 12 ? true : monthLeads
    return found(leads ? valid(y, a, b) : valid(y, b, a), match)
  }
  match = nextWeekday.exec(text)
  if (match) {
    const wanted = weekdays.indexOf(match[1]!.toLowerCase())
    const ahead = (wanted - dateOf(received).getDay() + 7) % 7
    return found(addDays(received, ahead), match)
  }
  return undefined
}

/** The first date in a text, with the words before it. */
export function findDay(text: string, received: Day) {
  for (const word of text.matchAll(/(?<![\w/.-])[\w]/g)) {
    const read = readDay(text.slice(word.index), received)
    if (read) return { ...read, index: word.index, before: text.slice(0, word.index) }
  }
  return undefined
}

/** Short enough for a row: today, tomorrow, or Jan 5. */
export function dayLabel(value: Day, today: Day): string {
  const away = daysBetween(today, value)
  if (away === 0) return 'today'
  if (away === 1) return 'tomorrow'
  if (away === -1) return 'yesterday'
  const date = dateOf(value)
  return date.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    ...(Math.abs(away) > 300 ? { year: 'numeric' as const } : {}),
  })
}
