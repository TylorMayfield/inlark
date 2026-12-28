import type { NativeFolder } from './jmap-native'

export type GmailSearchFilters = {
  sender: string
  age: '' | '7d' | '30d' | '1y'
  attachment: boolean
  /** Only mail to or from this person. */
  person?: { name: string; email: string }
}

export const emptyGmailFilters: GmailSearchFilters = { sender: '', age: '', attachment: false }

export function gmailSearchFolder(folders: NativeFolder[], current: string) {
  const all = folders.filter((folder) => folder.role === 'archive')
  return all.length === 1 ? { id: all[0].id, all: true } : { id: current, all: false }
}

export function buildGmailSearch(text: string, filters: GmailSearchFilters): string {
  if (/[\u0000-\u001f\u007f-\u009f]/u.test(text)) {
    throw new Error('Search cannot include control characters.')
  }
  const sender = filters.sender.trim()
  // Treat the filter as a single Gmail sender/address term, not as more search syntax.
  if (sender && !/^[\p{L}\p{N}][\p{L}\p{N}.@_+%-]*$/u.test(sender)) {
    throw new Error('Enter a sender email address or domain, such as amazon.com.')
  }
  const person = filters.person?.email.trim()
  if (person && !/^[^\s"(){}]+@[^\s"(){}]+$/u.test(person)) {
    throw new Error('That address can’t be searched for.')
  }
  const extra = [
    person && `(from:${person} OR to:${person} OR cc:${person})`,
    sender && 'from:' + sender,
    filters.age && 'newer_than:' + filters.age,
    filters.attachment && 'has:attachment',
  ].filter(Boolean)
  const query = text.trim()
  const combined = [...(extra.length && query ? ['(' + query + ')'] : [query]), ...extra]
    .filter(Boolean)
    .join(' ')
  if (new TextEncoder().encode(combined).length > 400) {
    throw new Error('That search is too long. Shorten the query or remove a filter.')
  }
  return combined
}
