import { Bookmark, Plus } from '@inlark/ui/icons'
import type { Editor, JSONContent } from '@tiptap/react'
import { useEffect, useRef, useState, type Ref } from 'react'
import { contactName, contactSearch } from '../contacts'
import { jiraError } from '../jira/model'
import { useSettled, useTickets } from '../jira/queries'
import { shortDate } from '../mail-date'
import { useContacts } from '../use-contacts'
import { raindropError } from '../raindrop/model'
import { useBookmarks, useRaindropAccount } from '../raindrop/runtime'
import { filterCases } from '../zephyr/library'
import { matches } from '../zephyr/model'
import { useCycles, useLibrary, useZephyrKey } from '../zephyr/runtime'
import type { NotePage } from './contracts'
import { itemHref, keyKind, type NoteItem, type NoteLinkKind } from './links'
import { pagesNamed, titleOf } from './model'
import { itemIcons, useOutside, type FoundEmail } from './outside'
import { PageIcon } from './PageIcon'
import { useNotes } from './runtime'
import { SuggestionMenu, type Suggestion, type SuggestionKeys } from './SuggestionMenu'

const groups: Record<NoteLinkKind, string> = {
  page: 'Pages',
  contact: 'Contacts',
  bookmark: 'Raindrop',
  ticket: 'Jira',
  test: 'Zephyr',
  email: 'Emails',
}
const order = Object.keys(groups) as NoteLinkKind[]

/** What `[[` offers: pages, contacts, tickets, tests and emails with these words. */
export function LinkMenu({
  editor,
  from,
  query: typed,
  only,
  page,
  link,
  create,
  dismiss,
  ref,
}: {
  editor: Editor
  from: number
  query: string
  /** The one kind to look for, when it was chosen from the menu. */
  only?: NoteLinkKind
  page: NotePage
  link: (node: JSONContent) => void
  create: (title: string) => void
  dismiss: () => void
  ref: Ref<SuggestionKeys>
}) {
  const notes = useNotes()
  const query = typed.trim()
  const settled = useSettled(query)
  /** Whether to look for this kind, given what is typed so far. */
  const wants = (kind: NoteLinkKind, text: string, least: number) =>
    only ? only === kind : text.length >= least
  const most = only ? 12 : 4

  const contacts = useContacts(notes.services.contacts)
  const people = wants('contact', query, 1)
    ? (contacts.found ?? [])
        .filter((contact) => contactSearch(contact, query))
        .sort((a, b) => contactName(a).localeCompare(contactName(b)))
    : []

  const raindrop = useRaindropAccount()
  const wantsBookmarks = wants('bookmark', settled, 2) && !!raindrop.data
  const bookmarks = useBookmarks(
    { collection: 0, ...(settled ? { text: settled } : {}) },
    wantsBookmarks,
  )

  const { jira, key, account, ready } = useZephyrKey()
  const wantsTickets = wants('ticket', settled, 2)
  const tickets = useTickets(
    settled ? { text: settled } : { view: 'mine', openOnly: true },
    wantsTickets && !!account,
  )
  const testAccount = wants('test', settled, 2) ? ready : null
  const library = useLibrary(testAccount)
  const cycles = useCycles(testAccount, true)
  const exact = keyKind(query)
  const typedKey = query.toUpperCase()
  const tests = testAccount
    ? [
        ...filterCases(library.data?.cases ?? [], query, {}, null).map((item) => ({
          kind: 'test' as const,
          key: item.key,
          name: item.name,
          detail: item.state ?? undefined,
        })),
        ...(cycles.data?.cycles ?? [])
          .filter((cycle) => matches(query, cycle.name, cycle.key))
          .map((cycle) => ({
            kind: 'cycle' as const,
            key: cycle.key,
            name: cycle.name,
            detail: 'Test cycle',
          })),
      ].sort((a, b) => Number(b.key === typedKey) - Number(a.key === typedKey))
    : []

  const emails = useEmails(query, settled, wants('email', query, 2))

  const item = (
    found: NoteItem,
    label: string,
    detail: string | undefined,
    group: NoteLinkKind,
  ): Suggestion => {
    const Icon = itemIcons[found.kind]
    const href = itemHref(found)
    return {
      id: href,
      label,
      detail,
      group: groups[group],
      icon: <Icon size={16} strokeWidth={1.65} aria-hidden />,
      run: () => link({ type: 'itemLink', attrs: { href, label } }),
    }
  }
  const found: Record<NoteLinkKind, Suggestion[]> = {
    page:
      only && only !== 'page'
        ? []
        : pagesNamed(
            [...notes.tree.byId.values()].filter(({ id }) => id !== page.id),
            query,
            query ? 5 : 8,
          ).map((other) => ({
            id: `page:${other.id}`,
            label: titleOf(other),
            detail: notes.tree
              .above(other.id)
              .map((above) => titleOf(above))
              .join(' / '),
            group: groups.page,
            icon: <PageIcon icon={other.icon} />,
            run: () => link({ type: 'pageLink', attrs: { id: other.id, label: titleOf(other) } }),
          })),
    contact: people.slice(0, most).map((contact) => {
      const email = contact.emails[0]?.value.trim()
      const name = contactName(contact)
      const detail = contact.organization || email
      return item(
        { kind: 'contact', id: contact.id, ...(email ? { email } : {}) },
        name,
        detail === name ? undefined : detail,
        'contact',
      )
    }),
    // An ordinary web link, so it also works in other apps and without Raindrop.
    bookmark: wantsBookmarks
      ? (bookmarks.bookmarks ?? []).slice(0, most).map(({ id, link: href, title, domain }) => ({
          id: `bookmark:${id}`,
          label: title,
          detail: domain,
          group: groups.bookmark,
          icon: <Bookmark size={16} strokeWidth={1.65} aria-hidden />,
          run: () =>
            link({ type: 'text', text: title, marks: [{ type: 'link', attrs: { href } }] }),
        }))
      : [],
    ticket: wantsTickets
      ? (tickets.tickets ?? [])
          .slice(0, most)
          .map((ticket) =>
            item(
              { kind: 'ticket', key: ticket.key, url: ticket.url },
              `${ticket.key} ${ticket.summary}`,
              ticket.status.name,
              'ticket',
            ),
          )
      : [],
    test: tests
      .slice(0, most)
      .map(({ kind, key, name, detail }) => item({ kind, key }, `${key} ${name}`, detail, 'test')),
    email: emails.found
      .slice(0, most)
      .map((email) =>
        item(
          email.item,
          email.subject,
          [email.from, email.date && shortDate(email.date)].filter(Boolean).join(' · '),
          'email',
        ),
      ),
  }
  const items = [...order]
    .sort((a, b) => Number(b === exact) - Number(a === exact))
    .flatMap((kind) => found[kind])
  if (
    query &&
    (!only || only === 'page') &&
    !found.page.some(({ label }) => label.toLowerCase() === query.toLowerCase())
  )
    items.push({
      id: 'new',
      label: `New page “${query}”`,
      group: 'New',
      icon: <Plus size={16} aria-hidden />,
      run: () => create(query),
    })

  const asked = wantsTickets && !!account
  const looking =
    (query !== settled && query.length > 1) ||
    jira.isLoading ||
    (asked && tickets.isFetching) ||
    (wantsBookmarks && bookmarks.isFetching) ||
    (only === 'bookmark' && raindrop.isLoading) ||
    (!!testAccount && (library.isLoading || cycles.isLoading)) ||
    emails.looking ||
    (only === 'test' && key.isLoading) ||
    (only === 'contact' && !contacts.found && !contacts.failed)
  const failed = [
    only === 'contact' && contacts.failed && 'your contacts',
    ((asked && tickets.error) || (only === 'ticket' && jira.error)) && 'Jira',
    ((testAccount && library.error) || (only === 'test' && (jira.error || key.error))) && 'Zephyr',
    ((wantsBookmarks && bookmarks.error) || (only === 'bookmark' && raindrop.error)) && 'Raindrop',
    emails.failed && 'your email',
  ].filter((name) => typeof name === 'string')
  const problem = tickets.error ?? library.error
  const reason = problem
    ? jiraError(problem).message
    : bookmarks.error && raindropError(bookmarks.error).message
  const missing =
    only === 'ticket' && jira.data === null
      ? 'Connect Jira in its tab first.'
      : only === 'test' && !jira.isLoading && !key.isLoading && !ready && !failed.length
        ? 'Connect Zephyr in its tab first.'
        : only === 'bookmark' && raindrop.data === null
          ? 'Connect Raindrop in its tab first.'
          : undefined
  const status =
    missing ??
    (looking
      ? 'Looking…'
      : failed.length
        ? `Couldn’t search ${failed.join(' or ')}.` +
          (failed.length === 1 && reason ? ` ${reason}` : '')
        : !query && !only
          ? 'Type to find contacts, bookmarks, tickets, tests and emails too'
          : !items.length
            ? only === 'email' && !query
              ? 'Type to find an email'
              : 'Nothing found'
            : undefined)
  return (
    <SuggestionMenu
      ref={ref}
      editor={editor}
      from={from}
      label="Link to"
      items={items}
      status={status}
      wide
      dismiss={dismiss}
    />
  )
}

/** What is on this computer at once, then what the mail server finds. */
function useEmails(query: string, settled: string, wanted: boolean) {
  const outside = useOutside()
  const latest = useRef(outside)
  latest.current = outside
  const text = wanted && settled.length > 2 ? settled : ''
  const [answer, setAnswer] = useState<{ text: string; found: FoundEmail[]; failed?: boolean }>({
    text: '',
    found: [],
  })
  useEffect(() => {
    if (!text) return
    let active = true
    latest.current.findEmails(text).then(
      (found) => active && setAnswer({ text, found }),
      () => active && setAnswer({ text, found: [], failed: true }),
    )
    return () => {
      active = false
    }
  }, [text])
  const known = new Set<string>()
  const answered = !!text && answer.text === text
  const found = [
    ...(wanted ? outside.savedEmails(query) : []),
    ...(answered && query === settled ? answer.found : []),
  ].filter(({ item }) => {
    const id = itemHref(item)
    return !known.has(id) && known.add(id)
  })
  return { found, looking: !!text && !answered, failed: answered && !!answer.failed }
}
