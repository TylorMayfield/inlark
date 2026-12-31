import { Mail, TestTube, Ticket, UserRound, type IconComponent } from '@inlark/ui/icons'
import { createContext, useContext, useRef } from 'react'
import { contactName, type Contact } from '../contacts'
import { useJira } from '../jira/runtime'
import { useZephyr } from '../zephyr/runtime'
import { ticketSite, type NoteItem } from './links'
import { notesError } from './model'
import { useNotes } from './runtime'

export type FoundEmail = {
  item: NoteItem & { kind: 'email' }
  subject: string
  from: string
  date: string | null
}

/** What the notes need from the workspace around them. */
export type NotesOutside = {
  show: (tab: 'jira' | 'zephyr') => void
  showContact: (id: string) => void
  /** Rejects with the reason when the email can't be found. */
  showEmail: (item: NoteItem & { kind: 'email' }) => Promise<void>
  /** Emails already on this computer. */
  savedEmails: (text: string) => FoundEmail[]
  findEmails: (text: string) => Promise<FoundEmail[]>
}
const Outside = createContext<NotesOutside | null>(null)
export const NotesOutsideProvider = Outside.Provider

export function useOutside() {
  const outside = useContext(Outside)
  if (!outside) throw new Error('Notes screens require NotesOutsideProvider.')
  return outside
}

export const itemIcons: Record<NoteItem['kind'], IconComponent> = {
  contact: UserRound,
  ticket: Ticket,
  test: TestTube,
  cycle: TestTube,
  email: Mail,
}

/** The person a link means. Another computer has the same people under other ids. */
export function linkedContact(
  contacts: readonly Contact[],
  { id, email }: { id: string; email?: string },
  label: string,
) {
  const address = email?.toLowerCase()
  return (
    contacts.find((contact) => contact.id === id) ??
    (address
      ? contacts.find((contact) =>
          contact.emails.some(({ value }) => value.trim().toLowerCase() === address),
        )
      : contacts.find((contact) => contactName(contact) === label))
  )
}

/** Opens a ticket, test or cycle in its own tab. */
export function useShowWork(show: (tab: 'jira' | 'zephyr') => void) {
  const jira = useJira()
  const zephyr = useZephyr()
  return (item: NoteItem & { kind: 'ticket' | 'test' | 'cycle' }) => {
    if (item.kind === 'ticket') {
      jira.setSearch('')
      jira.select(item.key)
      show('jira')
    } else if (item.kind === 'cycle') {
      zephyr.setView('cycles')
      zephyr.openCycle(item.key)
      show('zephyr')
    } else {
      zephyr.setView('library')
      zephyr.select(item.key)
      show('zephyr')
    }
  }
}

/** Opens what a link in a page leads to, in the tab it belongs to. */
export function useOpenItem() {
  const outside = useOutside()
  const jira = useJira()
  const showWork = useShowWork(outside.show)
  const { services, setMessage } = useNotes()
  const latest = useRef(0)
  return async (item: NoteItem, label: string) => {
    const attempt = ++latest.current
    try {
      if (item.kind === 'contact') {
        const contact = linkedContact(await services.contacts(), item, label)
        if (contact) outside.showContact(contact.id)
        else
          setMessage({ text: `${label || 'This person'} isn’t in the contacts on this computer.` })
      } else if (item.kind === 'ticket') {
        const account = await jira.client
          .fetchQuery({
            queryKey: ['account'],
            queryFn: jira.services.status,
            staleTime: Infinity,
          })
          .catch(() => undefined)
        // A ticket this Jira doesn't have can still be read in the browser.
        if (account === null || (account && account.site.toLowerCase() !== ticketSite(item.url)))
          return await services.openLink(item.url)
        showWork(item)
      } else if (item.kind === 'cycle' || item.kind === 'test') showWork(item)
      else {
        const waiting = setTimeout(() => setMessage({ text: 'Finding this email…' }), 400)
        try {
          await outside.showEmail(item)
          setMessage(null)
        } finally {
          clearTimeout(waiting)
        }
      }
    } catch (cause) {
      if (attempt !== latest.current) return
      setMessage({
        text:
          typeof cause === 'string'
            ? cause
            : cause instanceof Error
              ? cause.message
              : notesError(cause).message,
      })
    }
  }
}
