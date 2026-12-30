import { Button, ContextMenuTarget, EmptyState, IconButton, Notice } from '@inlark/ui'
import { ExternalLink, Eye, RefreshCw, Search, Ticket, X } from '@inlark/ui/icons'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { copyContextText } from '../ContextMenus'
import { MailListLoading } from '../LoadingStates'
import { shortDate } from '../mail-date'
import { ScreenHeader } from '../ScreenHeader'
import type { JiraAccount, JiraError, JiraTicket, JiraView } from './contracts'
import { JiraConnect } from './JiraConnect'
import { jiraViews } from './JiraNavigation'
import { digest, dueLabel, groupResults, groupTickets, isUnseen, jiraError } from './model'
import type { JiraGroup } from './model'
import { useTickets } from './queries'
import { useJira, useJiraAccount } from './runtime'
import { PriorityMark, StatusMark } from './StatusMark'
import { TicketView } from './TicketView'
import './jira.css'

const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'
const empty: Record<JiraView, [string, string]> = {
  mine: ['Nothing on your plate', 'Tickets assigned to you will show up here.'],
  watching: [
    'You’re not watching anything',
    'Open a ticket and press W to follow what happens to it.',
  ],
  reported: ['Nothing reported yet', 'Tickets you create in Jira will show up here.'],
}

export function JiraWorkspace({ active }: { active: boolean }) {
  const { data: account, error, refetch, isPending } = useJiraAccount()
  if (isPending) return <div className="jira" role="status" aria-label="Opening Jira" />
  if (error) {
    const failure = jiraError(error)
    return (
      <div className="jira">
        {failure.kind === 'signIn' ? (
          <JiraConnect />
        ) : (
          <Notice
            layout="page"
            className="min-h-0 flex-1"
            title="Jira couldn’t be opened."
            action={{ label: 'Try again', run: () => void refetch() }}
          >
            {failure.message}
          </Notice>
        )}
      </div>
    )
  }
  return (
    <div className="jira">
      {account ? (
        <Tickets key={account.site + account.id} account={account} active={active} />
      ) : (
        <JiraConnect />
      )}
    </div>
  )
}

function useSettled(value: string, delay = 300) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), value ? delay : 0)
    return () => clearTimeout(timer)
  }, [value, delay])
  return value ? settled : ''
}

function Tickets({ account, active }: { account: JiraAccount; active: boolean }) {
  const jira = useJira()
  const { view, selected, select, search, setSearch, openOnly, setOpenOnly } = jira
  const text = useSettled(search.trim())
  const searching = !!search.trim()
  const [reconnecting, setReconnecting] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)

  const listed = useTickets({ view }, !searching)
  const involved = useTickets({ text, openOnly, involved: true }, searching && !!text)
  const everything = useTickets({ text, openOnly }, searching && !!text)
  const results = searching ? [involved, everything] : [listed]
  const main = searching ? everything : listed
  const cause = results.find((result) => result.error)?.error
  const failure: JiraError | null = cause ? jiraError(cause) : null
  const seen = jira.seenFor(account)
  const now = Date.now()
  const loaded = searching ? !!text && !!involved.tickets && !!everything.tickets : !!listed.tickets
  const groups: JiraGroup[] = !loaded
    ? []
    : searching
      ? groupResults(involved.tickets ?? [], everything.tickets ?? [])
      : groupTickets(view, listed.tickets ?? [], now)
  const tickets = groups.flatMap((group) => group.tickets)
  const fetching = results.some((result) => result.isFetching)
  const title = searching ? 'Search' : jiraViews.find((item) => item.id === view)!.label
  const subtitle =
    !searching && loaded && view === 'mine' && !listed.hasNextPage
      ? digest(listed.tickets ?? [], now)
      : undefined

  function step(direction: 1 | -1) {
    if (!tickets.length) return
    const index = tickets.findIndex((ticket) => ticket.key === selected)
    const next =
      index < 0
        ? direction === 1
          ? 0
          : tickets.length - 1
        : Math.max(0, Math.min(tickets.length - 1, index + direction))
    select(tickets[next]!.key)
  }
  function closeTicket() {
    const row = list.current?.querySelector<HTMLElement>(`[data-ticket="${selected}"]`)
    select('')
    requestAnimationFrame(() => row?.focus())
  }
  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined)
  useLayoutEffect(() => {
    keys.current = (event) => {
      if (!active || event.defaultPrevented || event.isComposing) return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('dialog, [role="dialog"], [role="menu"], [role="listbox"]')) return
      const modified = event.metaKey || event.ctrlKey
      const key = event.key.toLowerCase()
      const typing = !!target?.closest('input, textarea, select, [contenteditable]')
      const focusSearch = modified
        ? !event.shiftKey && !event.altKey && (key === 'k' || key === 'f')
        : key === '/' && !typing
      if (focusSearch) {
        event.preventDefault()
        field.current?.focus()
        field.current?.select()
        return
      }
      if (modified || event.altKey || event.shiftKey || typing) return
      if (key === 'escape') {
        if (!selected && !searching) return
        event.preventDefault()
        if (selected) closeTicket()
        else setSearch('')
      } else if (key === 'j' || key === 'k') {
        event.preventDefault()
        step(key === 'j' ? 1 : -1)
      } else {
        const action = { s: 'status', w: 'watch', o: 'open', i: 'assign', c: 'comment' }[key]
        if (!action || event.repeat || !selected) return
        const control = root.current?.querySelector<HTMLElement>(`[data-jira-action="${action}"]`)
        if (!control) return
        event.preventDefault()
        control.focus()
        if (action === 'comment') control.scrollIntoView({ block: 'nearest' })
        else control.click()
      }
    }
  })
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keys.current(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])
  useEffect(() => {
    if (selected)
      list.current
        ?.querySelector(`[data-ticket="${selected}"]`)
        ?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  if (reconnecting) return <JiraConnect previous={account} cancel={() => setReconnecting(false)} />
  return (
    <div ref={root} className="jira-split" data-open={!!selected || undefined}>
      <section aria-label={title} className="jira-list">
        <ScreenHeader title={title} subtitle={subtitle} bordered={false}>
          <IconButton
            label={fetching ? 'Refreshing…' : 'Refresh'}
            onClick={() => void jira.client.refetchQueries({ type: 'active' })}
          >
            <RefreshCw
              size={15}
              className={fetching ? 'motion-safe:animate-spin' : undefined}
              aria-hidden
            />
          </IconButton>
        </ScreenHeader>
        <form
          role="search"
          className="jira-search"
          onSubmit={(event) => {
            event.preventDefault()
            if (tickets[0]) select(tickets[0].key)
          }}
        >
          <Search size={14} aria-hidden />
          <input
            ref={field}
            type="text"
            aria-label="Search all tickets"
            placeholder="Search all tickets, or type a key"
            title={shortcut}
            value={search}
            maxLength={200}
            spellCheck={false}
            onChange={(event) => setSearch(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                if (search) setSearch('')
                else event.currentTarget.blur()
              } else if (event.key === 'ArrowDown') {
                event.preventDefault()
                list.current?.querySelector<HTMLElement>('[data-ticket]')?.focus()
              }
            }}
          />
          {searching && (
            <>
              <button
                type="button"
                className="jira-filter"
                aria-pressed={openOnly}
                title="Hide finished tickets"
                onClick={() => setOpenOnly(!openOnly)}
              >
                Open only
              </button>
              <button
                type="button"
                className="jira-clear"
                aria-label="Clear search"
                onClick={() => {
                  setSearch('')
                  field.current?.focus()
                }}
              >
                <X size={14} aria-hidden />
              </button>
            </>
          )}
        </form>
        {failure && (
          <Notice
            layout="bar"
            tone={failure.kind === 'network' ? 'warning' : 'error'}
            action={
              failure.kind === 'signIn'
                ? { label: 'Reconnect', run: () => setReconnecting(true) }
                : {
                    label: 'Try again',
                    run: () => results.forEach((result) => void result.refetch()),
                  }
            }
          >
            {failure.message}
          </Notice>
        )}
        <div
          ref={list}
          className="jira-rows"
          onKeyDown={(event) => {
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
            const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-ticket]')]
            const index = rows.indexOf(document.activeElement as HTMLElement)
            if (index < 0) return
            event.preventDefault()
            rows[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
          }}
        >
          {!loaded
            ? !failure && <MailListLoading label="Loading tickets" />
            : !tickets.length && (
                <EmptyState
                  icon={searching ? Search : Ticket}
                  title={searching ? 'No matching tickets' : empty[view][0]}
                  description={
                    searching
                      ? openOnly
                        ? 'Finished tickets are hidden.'
                        : 'Try fewer words, or the ticket’s key.'
                      : empty[view][1]
                  }
                >
                  {searching && openOnly && (
                    <Button size="small" onClick={() => setOpenOnly(false)}>
                      Show finished too
                    </Button>
                  )}
                </EmptyState>
              )}
          {groups.map((group) => (
            <section key={group.id} aria-labelledby={`jira-group-${group.id}`}>
              <h3 id={`jira-group-${group.id}`}>
                {group.label} <span>{group.tickets.length}</span>
              </h3>
              <ul>
                {group.tickets.map((ticket) => (
                  <TicketRow
                    key={ticket.key}
                    ticket={ticket}
                    now={now}
                    unseen={isUnseen(ticket, seen)}
                    current={ticket.key === selected}
                    open={() => select(ticket.key)}
                  />
                ))}
              </ul>
            </section>
          ))}
          {loaded && main.hasNextPage && (
            <Button
              variant="ghost"
              size="small"
              className="mx-auto my-3 flex"
              disabled={main.isFetchingNextPage}
              onClick={() => void main.fetchNextPage()}
            >
              {main.isFetchingNextPage ? 'Loading…' : 'Show more'}
            </Button>
          )}
        </div>
      </section>
      <div className="jira-reader">
        {selected ? (
          <TicketView
            key={selected}
            ticketKey={selected}
            preview={tickets.find((ticket) => ticket.key === selected)}
            account={account}
            close={closeTicket}
          />
        ) : (
          loaded &&
          tickets.length > 0 && (
            <div className="jira-hint">
              <Ticket size={26} strokeWidth={1.3} aria-hidden />
              <p>
                <kbd>J</kbd> <kbd>K</kbd> to go through your tickets
              </p>
            </div>
          )
        )}
      </div>
    </div>
  )
}

function TicketRow({
  ticket,
  now,
  unseen,
  current,
  open,
}: {
  ticket: JiraTicket
  now: number
  unseen: boolean
  current: boolean
  open: () => void
}) {
  const { services, changed } = useJira()
  const due = dueLabel(ticket, now)
  return (
    <ContextMenuTarget
      label="Ticket actions"
      items={[
        { label: 'Open ticket', icon: <Ticket size={14} />, onSelect: open },
        {
          label: ticket.watching ? 'Stop watching' : 'Watch',
          icon: <Eye size={14} />,
          onSelect: () =>
            void services
              .watch(ticket.key, !ticket.watching)
              .then(changed)
              // Opening the ticket shows its real state and lets the person try again.
              .catch(open),
        },
        {
          label: 'Open in browser',
          icon: <ExternalLink size={14} />,
          onSelect: () => void services.open(ticket.url).catch(() => undefined),
        },
        { separator: true },
        { label: 'Copy key', onSelect: () => copyContextText(ticket.key) },
        { label: 'Copy link', onSelect: () => copyContextText(ticket.url) },
      ]}
    >
      <li>
        <button
          type="button"
          className="jira-row"
          data-ticket={ticket.key}
          data-unseen={unseen || undefined}
          aria-current={current || undefined}
          onClick={open}
        >
          <StatusMark status={ticket.status} size={15} />
          <span className="jira-row-line">
            <span className="jira-row-title">{ticket.summary}</span>
            <PriorityMark priority={ticket.priority} />
            {unseen && <i className="jira-dot" role="img" aria-label="Changed since you looked" />}
          </span>
          <span className="jira-row-line jira-row-about">
            <span className="jira-key">{ticket.key}</span>
            <span className="truncate">{ticket.status.name}</span>
            {!ticket.assignee?.me && (
              <span className="truncate">{ticket.assignee?.name ?? 'Unassigned'}</span>
            )}
            {due && due.tone !== 'later' ? (
              <span className={`jira-row-time jira-due-${due.tone}`}>{due.label}</span>
            ) : (
              <time className="jira-row-time" dateTime={ticket.updated}>
                {shortDate(ticket.updated)}
              </time>
            )}
          </span>
        </button>
      </li>
    </ContextMenuTarget>
  )
}
