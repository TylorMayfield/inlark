import { Avatar, Button } from '@inlark/ui'
import { LockKeyhole, UserRound } from '@inlark/ui/icons'
import { useQueries, useQuery } from '@tanstack/react-query'
import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { JiraAccount, JiraPerson, JiraServices, JiraTicket } from './contracts'
import { colorOf, jiraError } from './model'
import { useSettled, useTickets } from './queries'
import { commentDraft, useJira } from './runtime'
import { StatusMark } from './StatusMark'
import {
  commentParts,
  folded,
  mentioned,
  suggestPeople,
  ticketSearch,
  typing,
  type Typing,
} from './tags'

const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl '
const none: never[] = []

const peopleQuery = (services: JiraServices, key: string, word: string) => ({
  queryKey: ['people', key, word],
  queryFn: () => services.people(key, word),
  staleTime: 5 * 60_000,
})
/** Whether a key someone typed is a real ticket, unlike "UTF-8". */
const keyQuery = (services: JiraServices, key: string) => ({
  queryKey: ['known-ticket', key],
  queryFn: async () =>
    (await services.tickets({ text: key })).tickets.some((ticket) => ticket.key === key),
  staleTime: 5 * 60_000,
})

/** The names and keys in a comment, matched with the people and tickets they stand for. */
function useTags(ticket: JiraTicket, text: string, picked: JiraPerson[], near: JiraPerson[]) {
  const { client, services } = useJira()
  const words = mentioned(useSettled(text, 250))
  const people = useQueries(
    { queries: words.people.map((word) => peopleQuery(services, ticket.key, word)) },
    client,
  )
  const tickets = useQueries(
    { queries: words.tickets.map((key) => keyQuery(services, key)) },
    client,
  )
  const read = () =>
    commentParts(text, {
      picked,
      people: (word) => {
        const found = client.getQueryData<JiraPerson[]>(['people', ticket.key, word])
        // The person's own name needs no answer from Jira. Others may share theirs.
        const known = found ? [...near, ...found] : near.filter((person) => person.me)
        return [...new Map(known.map((person) => [person.id, person])).values()]
      },
      ticket: (key) => key === ticket.key || !!client.getQueryData(['known-ticket', key]),
    })
  // Both lists are only here to draw again once an answer arrives.
  void people
  void tickets
  return {
    parts: read(),
    /** For sending right after typing, when some answers may still be on their way. */
    async settle() {
      const { people, tickets } = mentioned(text)
      await Promise.allSettled([
        ...people.map((word) => client.fetchQuery(peopleQuery(services, ticket.key, word))),
        ...tickets.map((key) => client.fetchQuery(keyQuery(services, key))),
      ])
      return read()
    },
  }
}

type Choice = { id: string; insert: string; person?: JiraPerson; content: ReactNode }

function useChoices(ticket: JiraTicket, typed: Typing | null, near: JiraPerson[]) {
  const { client, services } = useJira()
  const person = typed?.kind === 'person'
  const word = person ? (folded(typed.text).split(/\s+/)[0] ?? '') : ''
  const settledWord = useSettled(word, 150)
  const found = useQuery(
    {
      ...peopleQuery(services, ticket.key, settledWord),
      enabled: person && !!settledWord,
      placeholderData: (previous: JiraPerson[] | undefined) => previous,
    },
    client,
  )
  const search = typed?.kind === 'ticket' ? ticketSearch(typed.text, ticket) : ''
  const settledSearch = useSettled(search, 250)
  const searched = useTickets({ text: settledSearch }, !!search && !!settledSearch)
  // Before anything is typed, the person's own tickets are the likely ones.
  const mine = useTickets({ view: 'mine' }, typed?.kind === 'ticket' && !search)
  if (!typed) return { choices: none as Choice[], note: '' }
  if (person) {
    const fresh = word === settledWord && !found.isPlaceholderData
    const people = suggestPeople(typed.text, near, (word && found.data) || none, fresh)
    return {
      choices: people.map((person): Choice => ({
        id: person.id,
        insert: `@${person.name}`,
        person,
        content: (
          <>
            <Avatar name={person.name} color={colorOf(person.id)} size={20} />
            <span className="truncate">{person.name}</span>
            {person.me && <span className="jira-choice-note">You</span>}
          </>
        ),
      })),
      // Someone writing on after a name isn't looking for a person any more.
      note: /\s/.test(typed.text)
        ? ''
        : found.error
          ? 'People couldn’t be loaded.'
          : fresh && found.data
            ? 'No one by that name can see this ticket.'
            : 'Looking for people…',
    }
  }
  const list = search ? searched : mine
  const waiting = search ? search !== settledSearch || searched.isPlaceholderData : false
  const tickets = (list.tickets ?? []).filter((item) => item.key !== ticket.key)
  return {
    choices: tickets.slice(0, 7).map((item): Choice => ({
      id: item.key,
      insert: item.key,
      content: (
        <>
          <StatusMark status={item.status} />
          <span className="jira-key">{item.key}</span>
          <span className="truncate">{item.summary}</span>
        </>
      ),
    })),
    note: /\s/.test(typed.text)
      ? ''
      : list.error
        ? 'Tickets couldn’t be loaded.'
        : waiting || list.isPending
          ? 'Looking for tickets…'
          : 'No tickets found.',
  }
}

/** Where a character of the field is, measured on the copy of its text behind it. */
function placeOf(marks: HTMLElement, at: number) {
  const walker = document.createTreeWalker(marks, NodeFilter.SHOW_TEXT)
  let left = at
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    if (left < node.length) {
      const range = document.createRange()
      range.setStart(node, left)
      range.setEnd(node, left + 1)
      return range.getBoundingClientRect()
    }
    left -= node.length
  }
  return null
}

/** Makes the field as tall as its text, and breaks the lines of the copy behind it alike. */
function fit(field: HTMLTextAreaElement, marks: HTMLElement | null) {
  field.style.height = 'auto'
  field.style.height = `${field.scrollHeight + 2}px`
  if (!marks) return
  // Less than the whole width beside a scroll bar.
  marks.style.width = `${field.clientWidth}px`
  marks.scrollTop = field.scrollTop
}

export function CommentForm({
  ticket,
  account,
  authors,
  posted,
}: {
  ticket: JiraTicket
  account: JiraAccount
  /** The people already in the conversation. */
  authors: JiraPerson[]
  posted: () => Promise<unknown>
}) {
  const { services } = useJira()
  const { site } = account
  const [text, setText] = useState(() => commentDraft.read(site, ticket.key))
  const [picked, setPicked] = useState(() => commentDraft.people(site, ticket.key))
  const [caret, setCaret] = useState<number | null>(null)
  // The start of the tag whose suggestions were closed with Escape.
  const [closed, setClosed] = useState(-1)
  const [active, setActive] = useState(0)
  // A customer can't unread something, so writing to one is always a deliberate choice.
  const [toCustomer, setToCustomer] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const marks = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const mounted = useRef(true)
  const id = useId()

  const near = useMemo(() => {
    const me = { id: account.id, name: account.name, me: true }
    // On service desks a reporter or commenter can be a customer, who can't be tagged.
    const others = ticket.serviceDesk
      ? [ticket.assignee]
      : [ticket.assignee, ticket.reporter, ...authors]
    const people = others.filter((person): person is JiraPerson => !!person && !person.me)
    return [...new Map([...people, me].map((person) => [person.id, person])).values()]
  }, [account, authors, ticket.assignee, ticket.reporter, ticket.serviceDesk])
  const tags = useTags(ticket, text, picked, near)
  const typed = caret === null || busy ? null : typing(text, caret, tags.parts)
  const { choices, note } = useChoices(ticket, typed && typed.at !== closed ? typed : null, near)
  const open = choices.length > 0 || !!note
  const index = Math.min(active, choices.length - 1)
  const tagged = [
    ...new Map(
      tags.parts.flatMap(({ person }) =>
        person ? [[person.id, person.id === account.id ? 'you' : person.name] as const] : [],
      ),
    ).values(),
  ]

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useLayoutEffect(() => {
    const element = field.current
    if (!element) return
    fit(element, marks.current)
    // The caret alone stays in view by itself, but not the row with the button below it.
    if (document.activeElement === element) element.form?.scrollIntoView({ block: 'nearest' })
  }, [text])
  // A narrower window breaks the text into more lines.
  useEffect(() => {
    const element = field.current
    if (!element) return
    let width = element.offsetWidth
    const watch = new ResizeObserver(() => {
      if (element.offsetWidth === width) return
      width = element.offsetWidth
      fit(element, marks.current)
    })
    watch.observe(element)
    return () => watch.disconnect()
  }, [])
  const at = open ? typed?.at : undefined
  useLayoutEffect(() => {
    const box = list.current
    const form = box?.parentElement
    const place = at === undefined || !marks.current ? null : placeOf(marks.current, at)
    if (!box || !form || !place) return
    const outer = form.getBoundingClientRect()
    const view = form.closest('.jira-ticket-body')?.getBoundingClientRect()
    const above = place.top - (view?.top ?? 0) > box.offsetHeight + 12
    box.style.left = `${Math.max(0, Math.min(place.left - outer.left - 6, outer.width - box.offsetWidth))}px`
    box.style.top = above ? 'auto' : `${place.bottom - outer.top + 5}px`
    box.style.bottom = above ? `${outer.bottom - place.top + 5}px` : 'auto'
  }, [at, text, choices.length])
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [index])

  function pick(choice: Choice) {
    const element = field.current
    if (!element || !typed || caret === null) return
    if (choice.person) {
      const { person } = choice
      // The last one picked is who a name shared by two people stands for.
      const people = [person, ...picked.filter((item) => item.name !== person.name)]
      setPicked(people)
      commentDraft.writePeople(site, ticket.key, people)
    }
    const next = text[caret]
    const insert = choice.insert + (next && /[\s.,;:!?)]/.test(next) ? '' : ' ')
    element.focus()
    element.setSelectionRange(typed.at, caret)
    // Unlike setting the text, this can be undone with the keyboard.
    if (!document.execCommand('insertText', false, insert)) {
      element.setRangeText(insert, typed.at, caret, 'end')
      element.dispatchEvent(new Event('input', { bubbles: true }))
    }
    setActive(0)
  }
  async function send() {
    if (busy || !text.trim()) return
    setBusy(true)
    setProblem('')
    try {
      const parts = await tags.settle()
      await services.comment(ticket.key, parts, ticket.serviceDesk && !toCustomer)
      commentDraft.write(site, ticket.key, '')
      if (mounted.current) {
        setText('')
        setPicked([])
      }
      await posted()
    } catch (cause) {
      const failure = jiraError(cause)
      if (mounted.current)
        setProblem(
          failure.kind === 'unconfirmed'
            ? 'Jira didn’t confirm your comment. Check whether it appears above before sending again.'
            : `Your comment wasn’t sent. ${failure.message}`,
        )
      if (failure.kind === 'unconfirmed') await posted()
    } finally {
      if (mounted.current) setBusy(false)
    }
  }
  return (
    <form
      className="jira-write"
      data-customer={(ticket.serviceDesk && toCustomer) || undefined}
      onSubmit={(event) => {
        event.preventDefault()
        void send()
      }}
    >
      <div className="jira-write-field">
        <div ref={marks} className="jira-write-marks" aria-hidden>
          {tags.parts.map((part, position) =>
            part.person || part.ticket ? (
              <mark key={position}>{part.text}</mark>
            ) : (
              <Fragment key={position}>{part.text}</Fragment>
            ),
          )}
          {/* A last empty line only has a height with something in it. */}
          {'\u200b'}
        </div>
        <textarea
          ref={field}
          aria-label={`Comment on ${ticket.key}`}
          data-jira-action="comment"
          aria-autocomplete="list"
          aria-controls={open ? `${id}-list` : undefined}
          aria-activedescendant={choices[index] && `${id}-${index}`}
          placeholder={
            !ticket.serviceDesk
              ? 'Write a comment…'
              : toCustomer
                ? 'Reply to the customer…'
                : 'Write a note for your team…'
          }
          rows={2}
          maxLength={30_000}
          value={text}
          readOnly={busy}
          onChange={(event) => {
            const { value, selectionStart } = event.currentTarget
            setText(value)
            setCaret(selectionStart)
            setActive(0)
            if (value[closed] !== text[closed]) setClosed(-1)
            commentDraft.write(site, ticket.key, value)
          }}
          onSelect={(event) => {
            const { selectionStart, selectionEnd } = event.currentTarget
            setCaret(selectionStart === selectionEnd ? selectionStart : null)
          }}
          onFocus={(event) => event.currentTarget.form?.scrollIntoView({ block: 'nearest' })}
          onBlur={() => setCaret(null)}
          onScroll={(event) => {
            if (marks.current) marks.current.scrollTop = event.currentTarget.scrollTop
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            const choice = choices[index]
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault()
              void send()
            } else if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              if (open && typed) setClosed(typed.at)
              else event.currentTarget.blur()
            } else if (!choice || event.altKey || event.metaKey || event.ctrlKey) {
              return
            } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              const step = event.key === 'ArrowDown' ? 1 : -1
              setActive((index + step + choices.length) % choices.length)
            } else if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey) {
              event.preventDefault()
              pick(choice)
            }
          }}
        />
      </div>
      {open && (
        <div ref={list} className="jira-choices jira-tag-choices">
          <div
            id={`${id}-list`}
            role="listbox"
            aria-label={typed?.kind === 'ticket' ? 'Tickets' : 'People'}
          >
            {choices.map((choice, position) => (
              <div
                key={choice.id}
                id={`${id}-${position}`}
                role="option"
                aria-selected={position === index}
                className="jira-choice"
                // Keeps the field focused, which is what holds the list open.
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => setActive(position)}
                onClick={() => pick(choice)}
              >
                {choice.content}
              </div>
            ))}
          </div>
          {!choices.length && (
            <p role="status" className="jira-choices-note">
              {note}
            </p>
          )}
        </div>
      )}
      {problem && (
        <p role="alert" className="jira-problem px-3">
          {problem}
        </p>
      )}
      <div className="jira-write-bar">
        {ticket.serviceDesk && (
          <div role="radiogroup" aria-label="Who sees this" className="jira-audience">
            <button
              type="button"
              role="radio"
              aria-checked={!toCustomer}
              disabled={busy}
              onClick={() => setToCustomer(false)}
            >
              <LockKeyhole size={12} aria-hidden /> Internal note
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={toCustomer}
              disabled={busy}
              onClick={() => setToCustomer(true)}
            >
              <UserRound size={12} aria-hidden /> Customer
            </button>
          </div>
        )}
        <span className="jira-write-hint">
          {tagged.length ? `Tags ${tagged.join(', ')}` : !text && '@ tags people, # tags tickets'}
        </span>
        <kbd>{modifier}↵</kbd>
        <Button type="submit" size="small" variant="primary" disabled={busy || !text.trim()}>
          {busy
            ? 'Sending…'
            : !ticket.serviceDesk
              ? 'Comment'
              : toCustomer
                ? 'Reply to customer'
                : 'Add note'}
        </Button>
      </div>
    </form>
  )
}
