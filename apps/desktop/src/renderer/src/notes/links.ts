/** What a page can link to outside the notes. */
export type NoteItem =
  /** The address finds the person on computers where the contact has another id. */
  | { kind: 'contact'; id: string; email?: string }
  | { kind: 'ticket'; key: string; url: string }
  | { kind: 'test'; key: string }
  | { kind: 'cycle'; key: string }
  /** A Gmail conversation by its number there, or another provider's email by its id. */
  | { kind: 'email'; provider: 'gmail' | 'jmap'; account: string; id: string }

/** The kinds a link can be looked for by. */
export type NoteLinkKind = 'page' | 'contact' | 'bookmark' | 'ticket' | 'test' | 'email'

const part = (text: string) =>
  encodeURIComponent(text).replace(/[()'!*]/g, (c) => '%' + c.charCodeAt(0).toString(16))
const ticketAddress =
  /^https:\/\/([a-z0-9-]+\.atlassian\.net)\/browse\/([a-z][a-z0-9_]+-\d+)\/?(?:[?#].*)?$/i
const zephyrKey = /^[A-Z][A-Z0-9_]*-([TR])\d+$/

/** Tickets keep their address in Jira, so those links also work in other apps. */
export function itemHref(item: NoteItem) {
  switch (item.kind) {
    case 'contact':
      return `inlark:contact/${part(item.id)}${item.email ? `?email=${part(item.email)}` : ''}`
    case 'ticket':
      return item.url
    case 'test':
    case 'cycle':
      return `inlark:zephyr/${part(item.key)}`
    case 'email':
      return `inlark:email/${item.provider}/${part(item.account)}/${part(item.id)}`
  }
}

export function linkedItem(href: string): NoteItem | undefined {
  const ticket = ticketAddress.exec(href)
  if (ticket) return { kind: 'ticket', key: ticket[2]!.toUpperCase(), url: href }
  if (!href.startsWith('inlark:')) return undefined
  const [path = '', query = ''] = href.slice('inlark:'.length).split('?')
  try {
    const [kind, ...rest] = path.split('/').map(decodeURIComponent)
    if (kind === 'contact' && rest.length === 1 && rest[0]) {
      const email = /^email=(.+)$/.exec(query)?.[1]
      return { kind, id: rest[0], ...(email ? { email: decodeURIComponent(email) } : {}) }
    }
    if (kind === 'zephyr' && rest.length === 1) {
      const type = zephyrKey.exec(rest[0]!)?.[1]
      return type ? { kind: type === 'R' ? 'cycle' : 'test', key: rest[0]! } : undefined
    }
    const [provider, account, id] = rest
    if (
      kind === 'email' &&
      rest.length === 3 &&
      (provider === 'gmail' || provider === 'jmap') &&
      account &&
      id
    )
      return { kind, provider, account, id }
  } catch {
    // An address nobody can read is shown as an ordinary link.
  }
  return undefined
}

/** The site a ticket is on. */
export const ticketSite = (url: string) => ticketAddress.exec(url)?.[1]?.toLowerCase()

/** Which app a typed key belongs to, so that an exact key comes first. */
export function keyKind(text: string): NoteLinkKind | undefined {
  const typed = text.trim().toUpperCase()
  if (zephyrKey.test(typed)) return 'test'
  return /^[A-Z][A-Z0-9_]+-\d+$/.test(typed) ? 'ticket' : undefined
}
