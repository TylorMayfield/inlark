import { useEffect, useRef, useState } from 'react'
import { contactName } from '../contacts'
import { useSettled, useTickets } from '../jira/queries'
import type { NoteMatch } from '../notes/contracts'
import { itemHref, keyKind, type NoteItem } from '../notes/links'
import { titleOf } from '../notes/model'
import { useNotes } from '../notes/runtime'
import { useContacts } from '../use-contacts'
import { useCycles, useLibrary, useZephyrKey } from '../zephyr/runtime'
import { contactsWith, hasWords, testsWith } from './find'

export type ElsewhereItem = { kind: 'page'; id: string } | Exclude<NoteItem, { kind: 'email' }>
export type ElsewhereRow = { id: string; item: ElsewhereItem; label: string; detail?: string }
export type ElsewhereKind = 'page' | 'contact' | 'test' | 'ticket'
export type ElsewherePlace = {
  kind: ElsewhereKind
  rows: ElsewhereRow[]
  /** There are more than these, but not how many. */
  unknown?: boolean
  problem?: string
  /** Keeps a row free for an answer that comes later, so the emails below never move. */
  held: boolean
}

/** Jira is asked over the network, so it waits for a longer pause than what is on this device. */
const jiraPause = 400
const order: ElsewhereKind[] = ['page', 'contact', 'test', 'ticket']

/** What the other tabs have for the words of a mail search. */
export function useElsewhere(query: string): ElsewherePlace[] {
  const notes = useNotes()
  const { services, pages } = notes
  const long = query.length > 2

  const [matches, setMatches] = useState<NoteMatch[]>([])
  useEffect(() => {
    let active = true
    services.search(query).then(
      (found) => active && setMatches(found),
      // The Notes tab says what is wrong with the notes.
      () => active && setMatches([]),
    )
    return () => {
      active = false
    }
  }, [services, query, pages])
  const contacts = useContacts(services.contacts)

  const { account, ready } = useZephyrKey()
  const tester = long ? ready : null
  const library = useLibrary(tester)
  const cycles = useCycles(tester, true)

  const settled = useSettled(query, jiraPause)
  const asksJira = long && !!account
  const asked = asksJira && settled.length > 2
  const tickets = useTickets({ text: settled }, asked)
  const jiraLooking =
    asksJira && (settled !== query || tickets.isPending || tickets.isPlaceholderData)

  const rows: Record<ElsewhereKind, ElsewhereRow[]> = {
    page: matches.flatMap(({ id, snippet }) => {
      const page = notes.tree.byId.get(id)
      return page
        ? [{ id, item: { kind: 'page', id }, label: titleOf(page), detail: snippet || undefined }]
        : []
    }),
    contact: contactsWith(contacts.found ?? [], query).map((contact) => {
      const label = contactName(contact)
      const detail = contact.organization || contact.emails[0]?.value.trim()
      return {
        id: contact.id,
        item: { kind: 'contact', id: contact.id },
        label,
        detail: detail === label ? undefined : detail,
      }
    }),
    test: tester
      ? testsWith(library.data?.cases ?? [], cycles.data?.cycles ?? [], query).map(
          ({ item, name, detail }) => ({
            id: itemHref(item),
            item,
            label: `${item.key} ${name}`,
            detail,
          }),
        )
      : [],
    ticket: (asksJira ? (tickets.tickets ?? []) : [])
      // While the next answer is on its way, the last one stays only where it still fits.
      .filter(({ key, summary }) => !jiraLooking || hasWords(`${key} ${summary}`, query))
      .map(({ key, url, summary, status }) => ({
        id: key,
        item: { kind: 'ticket', key, url },
        label: `${key} ${summary}`,
        detail: status.name,
      })),
  }

  const waited = useRef({ query, kinds: new Set<ElsewhereKind>() })
  if (waited.current.query !== query) waited.current = { query, kinds: new Set() }
  if (jiraLooking) waited.current.kinds.add('ticket')
  if (tester && (library.isLoading || cycles.isLoading)) waited.current.kinds.add('test')

  const exact = keyKind(query)
  return [...order]
    .sort((a, b) => Number(b === exact) - Number(a === exact))
    .map((kind) => ({
      kind,
      rows: rows[kind],
      unknown: kind === 'ticket' && tickets.hasNextPage,
      problem:
        kind === 'ticket' && asked && !jiraLooking && tickets.error
          ? 'Couldn’t search Jira.'
          : kind === 'test' && tester && (library.error || cycles.error) && !rows.test.length
            ? 'Couldn’t search Zephyr.'
            : undefined,
      held: waited.current.kinds.has(kind),
    }))
}
