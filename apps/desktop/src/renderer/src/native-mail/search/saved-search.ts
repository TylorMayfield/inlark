import type { SavedClause, SavedField, SavedQuery, SavedTerm } from '../contracts'

type Token =
  | { kind: 'open' | 'close' | 'or' | 'and' }
  | { kind: 'word'; text: string; quoted: boolean; field: SavedField; not: boolean }
  /** An operator or a minus sign in front of a group. */
  | { kind: 'group'; field?: SavedField; not: boolean }
  | { kind: 'filter'; name: string; value: string; not: boolean }

const fields: Record<string, SavedField> = {
  from: 'from',
  to: 'to',
  cc: 'to',
  subject: 'subject',
  filename: 'file',
}
const filters = ['is', 'has', 'newer_than', 'older_than', 'after', 'before', 'newer', 'older']
/** Gmail's other operators. Only Gmail can answer these. */
const gmailOnly =
  /^(?:in|label|category|list|size|larger|smaller|deliveredto|bcc|rfc822msgid|around)$/

/** Gmail's syntax in pieces, or nothing when it uses something only Gmail understands. */
function tokens(text: string): Token[] | undefined {
  const found: Token[] = []
  let rest = text
  for (;;) {
    rest = rest.trimStart()
    if (!rest) return found
    const mark = rest[0]
    if (mark === '(' || mark === ')') {
      found.push({ kind: mark === '(' ? 'open' : 'close' })
      rest = rest.slice(1)
      continue
    }
    if (mark === '{' || mark === '}') return undefined
    const [, minus, name = '', value] = /^(-?)(?:([a-z][a-z\d_]*):)?([^]*)$/i.exec(rest)!
    const operator = name.toLowerCase()
    if (gmailOnly.test(operator)) return undefined
    const field = fields[operator]
    const filter = filters.includes(operator)
    // Something like "re:" or a web address is only text.
    const known = !name || !!field || filter
    const body = known ? value : rest.slice(minus.length)
    const not = !!minus
    if (body[0] === '(' && !filter) {
      found.push({ kind: 'group', field, not })
      rest = body
      continue
    }
    const [piece, quoted, plain] = /^(?:"([^"]*)"?|([^\s()"{}]*))/.exec(body)!
    rest = body.slice(piece.length)
    const word = quoted ?? plain ?? ''
    if (filter) found.push({ kind: 'filter', name: operator, value: word.toLowerCase(), not })
    else if (!name && !not && quoted === undefined && (word === 'OR' || word === 'AND'))
      found.push({ kind: word === 'OR' ? 'or' : 'and' })
    else if (word)
      found.push({
        kind: 'word',
        text: word,
        quoted: quoted !== undefined,
        field: field ?? 'any',
        not,
      })
    // A stray brace or quote would never be used up.
    else if (!piece && rest === body && !/^[\s()]|^$/.test(rest)) return undefined
  }
}

const day = 86_400
const spans: Record<string, number> = { h: 3600, d: day, w: 7 * day, m: 30 * day, y: 365 * day }

function moment(name: string, value: string, now: Date): number | undefined {
  if (name.endsWith('_than')) {
    const [, count, unit] = /^(\d{1,4})([hdwmy])$/.exec(value) ?? []
    return count ? Math.floor(now.valueOf() / 1000) - Number(count) * spans[unit] : undefined
  }
  if (/^\d{9,11}$/.test(value)) return Number(value)
  const [, year, month, date] = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(value) ?? []
  return year
    ? Math.floor(new Date(Number(year), Number(month) - 1, Number(date)).valueOf() / 1000)
    : undefined
}

function applyFilter(
  query: SavedQuery,
  { name, value, not }: { name: string; value: string; not: boolean },
  now: Date,
): boolean {
  if (name === 'has' && value === 'attachment') query.attachment = !not
  else if (name === 'is' && (value === 'read' || value === 'unread'))
    query.read = (value === 'read') !== not
  else if (name === 'is' && value === 'starred') query.starred = !not
  else if (name === 'is' && value === 'important') query.important = !not
  else if (name === 'is' || name === 'has' || not) return false
  else {
    const at = moment(name, value, now)
    if (at === undefined) return false
    if (name === 'after' || name.startsWith('newer')) query.after = Math.max(query.after ?? at, at)
    else query.before = Math.min(query.before ?? at, at)
  }
  return true
}

/**
 * A Gmail search as the copy on this device can answer it. Nothing when it asks for something
 * only Gmail knows, such as a label, so a result is never quietly wrong.
 */
export function savedQuery(text: string, now = new Date()): SavedQuery | undefined {
  const list = tokens(text)
  if (!list) return undefined
  const query: SavedQuery = { all: [] }
  let at = 0

  /** Everything up to a closing bracket, as clauses that must all hold. */
  function all(field?: SavedField): SavedClause[] | undefined {
    const clauses: SavedClause[] = []
    let joining = false
    while (at < list!.length && list![at].kind !== 'close') {
      const token = list![at++]
      if (token.kind === 'and') continue
      if (token.kind === 'or') {
        if (!clauses.length || at >= list!.length) continue
        joining = true
        continue
      }
      let next: SavedClause[] | undefined
      if (token.kind === 'filter') {
        // Dates and states narrow the whole search, so they can't be one of several choices.
        if (joining || field || (list![at] as Token | undefined)?.kind === 'or') return undefined
        if (!applyFilter(query, token, now)) return undefined
        continue
      }
      if (token.kind === 'word') {
        const term: SavedTerm = { field: token.field, text: token.text }
        if (field && term.field === 'any') term.field = field
        // Gmail knows which addresses are the user's own.
        if ((term.field === 'from' || term.field === 'to') && /^me$/i.test(term.text))
          return undefined
        if (token.quoted) term.exact = true
        next = [token.not ? { any: [term], not: true } : { any: [term] }]
      } else {
        const not = token.kind === 'group' && token.not
        if (token.kind === 'group') at++
        next = all((token.kind === 'group' && token.field) || field)
        // A bracket still being typed counts as closed.
        at++
        if (!next) return undefined
        if (not) {
          if (next.length > 1 || next[0]?.not) return undefined
          next = next.map(({ any }) => ({ any, not: true }))
        }
      }
      if (joining) {
        const last = clauses.at(-1)!
        if (next.length !== 1 || next[0].not || last.not) return undefined
        clauses[clauses.length - 1] = { any: [...last.any, ...next[0].any] }
        joining = false
      } else clauses.push(...next)
    }
    return clauses
  }

  const clauses = all()
  if (!clauses || at < list.length) return undefined
  query.all = clauses
  return clauses.length || Object.keys(query).length > 1 ? query : undefined
}
