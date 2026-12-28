import type { NativeAddress } from '../contracts'

const key = (address: NativeAddress) => address.email.trim().toLowerCase()
const automated =
  /^(?:no-?reply|do-?not-?reply|notifications?|alerts?|bounces?|mailer-daemon)(?:[+@._-]|$)/i

/**
 * People to offer while an address is typed. Saved contacts come first, then the people the user
 * writes to most, then people who wrote to them.
 */
export function recipientSuggestions({
  contacts = [],
  correspondents = [],
  senders = [],
  own = [],
}: {
  contacts?: readonly NativeAddress[]
  correspondents?: readonly NativeAddress[]
  senders?: readonly NativeAddress[]
  own?: readonly string[]
}): { name: string; email: string }[] {
  const found = new Map<string, { name: string; email: string }>()
  const skipped = new Set(own.map((email) => email.trim().toLowerCase()))
  for (const address of [
    ...contacts,
    ...correspondents,
    ...senders.filter((sender) => !automated.test(sender.email.trim())),
  ]) {
    const id = key(address)
    if (!id || skipped.has(id)) continue
    const name = address.name?.trim() ?? ''
    const known = found.get(id)
    if (!known) found.set(id, { name: name.toLowerCase() === id ? '' : name, email: id })
    else if (!known.name && name && name.toLowerCase() !== id) known.name = name
  }
  return [...found.values()]
}

/** Everyone in some sent mail, those written to most often first. */
export function rankCorrespondents(
  messages: readonly { to?: NativeAddress[] | null; cc?: NativeAddress[] | null }[],
): NativeAddress[] {
  const people = new Map<string, { address: NativeAddress; count: number }>()
  for (const message of messages)
    for (const address of [...(message.to ?? []), ...(message.cc ?? [])]) {
      const id = key(address)
      if (!id) continue
      const known = people.get(id)
      if (!known) people.set(id, { address: { name: address.name, email: id }, count: 1 })
      else {
        known.count++
        known.address.name ||= address.name
      }
    }
  return [...people.values()].sort((a, b) => b.count - a.count).map(({ address }) => address)
}

/** The addresses in a saved recipient line, with the names we know. */
export function namedRecipients(
  line: string,
  people: readonly NativeAddress[],
): { name: string; email: string }[] {
  return line
    .split(/[,;]/)
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((email) => ({
      name: people.find((person) => key(person) === email.toLowerCase())?.name?.trim() || '',
      email,
    }))
}

/** “Priya Nair and Jonas Weber”, or “Priya Nair, Jonas Weber and 2 others”. */
export function recipientSummary(recipients: readonly { name: string; email: string }[]): string {
  const names = recipients.map(({ name, email }) => name || email)
  if (names.length <= 2) return names.join(' and ')
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`
  return `${names[0]}, ${names[1]} and ${names.length - 2} others`
}
