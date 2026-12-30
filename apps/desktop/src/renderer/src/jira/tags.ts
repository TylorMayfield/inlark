import type { JiraCommentPart, JiraPerson, JiraTicket } from './contracts'

const letter = /[\p{L}\p{N}_]/u
/** The characters a tag may follow. An address such as sam@example.test tags no one. */
const opens = (before: string | undefined) => !before || /[\s([{"'“‘,;:/]/.test(before)
const handleAt = /@([\p{L}\p{N}][\p{L}\p{N}._'’-]*)/uy
const keyAt = /[A-Z][A-Z0-9_]+-\d+/y
const urlAt = /https?:\/\/\S+/y

export const folded = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
const words = (name: string) => folded(name).split(/[\s,]+/)

function match(pattern: RegExp, text: string, at: number) {
  pattern.lastIndex = at
  return pattern.exec(text)
}

type Word = { at: number; kind: 'person' | 'ticket'; word: string }

/** Everything in a comment that could be a tag. */
function* candidates(text: string): Generator<Word, void, number | undefined> {
  for (let at = 0; at < text.length; at++) {
    const before = text[at - 1]
    const url = match(urlAt, text, at)
    if (url) {
      at += url[0].length - 1
      continue
    }
    if (text[at] === '@' && opens(before)) {
      const word = match(handleAt, text, at)?.[1]!.replace(/[.'’-]+$/, '')
      if (word) at += ((yield { at, kind: 'person', word }) ?? 1) - 1
      continue
    }
    if (before && (letter.test(before) || /[-/.]/.test(before))) continue
    const key = match(keyAt, text, at)?.[0]
    if (!key) continue
    const next = text[at + key.length]
    if (!next || !(letter.test(next) || next === '-')) yield { at, kind: 'ticket', word: key }
    at += key.length - 1
  }
}

/** The names and keys to look up before a comment can be sent. */
export function mentioned(text: string) {
  const found = { person: new Set<string>(), ticket: new Set<string>() }
  for (const { kind, word } of candidates(text))
    found[kind].add(kind === 'person' ? folded(word) : word)
  return { people: [...found.person], tickets: [...found.ticket] }
}

/**
 * Who "@sam" is. Several people can share a name, and then it is no one until one is picked,
 * except that a person's own name always means themselves.
 */
export function named(word: string, people: JiraPerson[]) {
  const matches = people.filter(
    ({ name }) => words(name).includes(folded(word)) || words(name).join('') === folded(word),
  )
  return matches.find((person) => person.me) ?? (matches.length === 1 ? matches[0]! : null)
}

export type Known = {
  /** People picked from the suggestions, which settles who a shared name means. */
  picked: JiraPerson[]
  /** Who a typed name can be. Undefined while that isn't known. */
  people: (word: string) => JiraPerson[] | undefined
  ticket: (key: string) => boolean
}

function fullName(text: string, at: number, people: JiraPerson[]) {
  return people
    .filter(({ name }) => {
      const end = at + 1 + name.length
      return (
        text.slice(at + 1, end).toLowerCase() === name.toLowerCase() &&
        !(text[end] && letter.test(text[end]))
      )
    })
    .sort((a, b) => b.name.length - a.name.length)[0]
}

/** Splits a comment into plain text and what is tagged in it. */
export function commentParts(text: string, known: Known): JiraCommentPart[] {
  const parts: JiraCommentPart[] = []
  let done = 0
  const add = (at: number, length: number, tag: Omit<JiraCommentPart, 'text'>) => {
    if (at > done) parts.push({ text: text.slice(done, at) })
    done = at + length
    parts.push({ text: text.slice(at, done), ...tag })
  }
  const all = candidates(text)
  let step = all.next()
  while (!step.done) {
    const { at, kind, word } = step.value
    let used: number | undefined
    if (kind === 'ticket') {
      if (known.ticket(word)) add(at, word.length, { ticket: word })
    } else {
      const people = known.people(folded(word)) ?? []
      const full = fullName(text, at, known.picked) ?? fullName(text, at, people)
      const person = full ?? named(word, people)
      if (person) {
        used = 1 + (full ? full.name.length : word.length)
        add(at, used, { person: { id: person.id, name: person.name } })
      }
    }
    step = all.next(used)
  }
  if (done < text.length) parts.push({ text: text.slice(done) })
  return parts
}

export type Typing = { at: number; kind: 'person' | 'ticket'; text: string }

/** What is being typed after an @ or #, up to the caret. */
export function typing(text: string, caret: number, parts: JiraCommentPart[]): Typing | null {
  const line = text.lastIndexOf('\n', caret - 1) + 1
  for (let at = caret - 1; at >= Math.max(line, caret - 60); at--) {
    const sign = text[at]
    if ((sign !== '@' && sign !== '#') || !opens(text[at - 1])) continue
    const typed = text.slice(at + 1, caret)
    if (/^\s/.test(typed) || typed.split(/\s+/).length > 4) return null
    if (sign === '#') return /^\d+\s/.test(typed) ? null : { at, kind: 'ticket', text: typed }
    let start = 0
    const tag = parts.find((part) => {
      const here = start === at
      start += part.text.length
      return here && part.person
    })
    // Nothing is left to choose once more is typed after a tag, or its whole name is there.
    if (tag && (/\s/.test(typed.slice(tag.text.length - 1)) || tag.text === `@${tag.person!.name}`))
      return null
    return { at, kind: 'person', text: typed }
  }
  return null
}

/**
 * The people to suggest: those already on the ticket first, then whom Jira found. Jira also
 * matches email addresses, so a single typed word trusts its answer.
 */
export function suggestPeople(
  typed: string,
  near: JiraPerson[],
  found: JiraPerson[],
  fresh: boolean,
) {
  const parts = words(typed).filter(Boolean)
  const fits = ({ name }: JiraPerson) =>
    parts.every((part) => words(name).some((word) => word.startsWith(part)))
  const all = [...near.filter(fits), ...(fresh && parts.length === 1 ? found : found.filter(fits))]
  return [...new Map(all.map((person) => [person.id, person])).values()].slice(0, 8)
}

/** What to search tickets for: a bare number means a ticket of the same project. */
export const ticketSearch = (typed: string, ticket: JiraTicket) =>
  /^\d+$/.test(typed) ? ticket.key.replace(/\d+$/, typed) : typed.trim()
