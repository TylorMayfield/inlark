import { contactName, type Contact } from '../contacts'
import type { NoteItem } from '../notes/links'
import type { Bookmark } from '../raindrop/contracts'
import type { ZephyrCase, ZephyrCycle } from '../zephyr/contracts'

const plain = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/\p{Mark}/gu, '')
    .toLowerCase()

/**
 * The words of a mail search that other tabs can look for. Nothing when it uses Gmail's operators
 * or leaves words out, because then only mail can answer it.
 */
export function wordsElsewhere(text: string): string {
  if (/(?:^|[\s({])-?[a-z_]+:\S/i.test(text) || /(?:^|\s)-[\p{L}\p{N}"(]/u.test(text)) return ''
  return text
    .replace(/["(){}]/g, ' ')
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word) && word !== 'OR' && word !== 'AND')
    .join(' ')
}

function begins(text: string, word: string) {
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1))
    if (at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1]!)) return true
  return false
}
/** Whether every word begins a word of the text, so “in” doesn’t find “kitchen”. */
export function hasWords(text: string, query: string) {
  const all = plain(text)
  return plain(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => begins(all, word))
}

/** People by name first, then by their company, addresses and numbers. */
export function contactsWith(contacts: readonly Contact[], query: string): Contact[] {
  const named = (contact: Contact) => hasWords(`${contactName(contact)} ${contact.nickname}`, query)
  return contacts
    .filter(
      (contact) =>
        named(contact) ||
        hasWords(
          [
            contactName(contact),
            contact.organization,
            contact.jobTitle,
            ...contact.tags,
            ...[...contact.emails, ...contact.phones].map(({ value }) => value),
          ].join(' '),
          query,
        ),
    )
    .sort(
      (a, b) => Number(named(b)) - Number(named(a)) || contactName(a).localeCompare(contactName(b)),
    )
}

/**
 * Bookmarks with these words. Raindrop also answers with what is only close in meaning, which would
 * put a row above the emails for almost any search.
 */
export const bookmarksWith = (bookmarks: readonly Bookmark[], query: string) =>
  bookmarks.filter(({ title, link, excerpt, note, tags }) =>
    hasWords([title, link, excerpt, note, ...tags].join(' '), query),
  )

export type FoundTest = {
  item: NoteItem & { kind: 'test' | 'cycle' }
  name: string
  detail?: string
}
/** Keys count only when one is typed. Otherwise a project’s name would find all of its tests. */
export function testsWith(
  cases: readonly ZephyrCase[],
  cycles: readonly ZephyrCycle[],
  query: string,
): FoundTest[] {
  const typed = query.toUpperCase()
  const isKey = /^[A-Z][A-Z0-9_]*-[TR]\d+$/.test(typed)
  const fits = (key: string, text: string) => (isKey ? key === typed : hasWords(text, query))
  return [
    ...cases
      .filter(({ key, name, labels }) => fits(key, [name, ...labels].join(' ')))
      .map(({ key, name, state }) => ({
        item: { kind: 'test' as const, key },
        name,
        detail: state ?? undefined,
      })),
    ...cycles
      .filter(({ key, name }) => fits(key, name))
      .map(({ key, name }) => ({
        item: { kind: 'cycle' as const, key },
        name,
        detail: 'Test cycle',
      })),
  ]
}
