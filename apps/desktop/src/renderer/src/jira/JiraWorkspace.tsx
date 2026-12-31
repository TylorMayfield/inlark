import { Button, ContextMenuTarget, EmptyState, IconButton, Notice, Select } from '@inlark/ui'
import { ExternalLink, Eye, Layers, Search, Ticket, X } from '@inlark/ui/icons'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { copyContextText } from '../ContextMenus'
import { MailListLoading } from '../LoadingStates'
import { shortDate } from '../mail-date'
import { ScreenHeader } from '../ScreenHeader'
import type { JiraAccount, JiraError, JiraPlace, JiraTicket, JiraView } from './contracts'
import { JiraCombine } from './JiraCombine'
import { JiraConnect } from './JiraConnect'
import { JiraDirectory } from './JiraDirectory'
import { jiraViews } from './JiraNavigation'
import { JiraRefresh } from './JiraRefresh'
import { JiraSprints, useSprints } from './JiraSprints'
import { JiraStar } from './JiraStar'
import {
  digest,
  dueLabel,
  everyone,
  groupBoard,
  groupRelease,
  groupResults,
  groupTeam,
  groupTickets,
  isUnseen,
  jiraError,
  ofPerson,
  peopleChoices,
  releaseSummary,
} from './model'
import type { JiraGroup } from './model'
import { useBoard, useSettled, useTickets } from './queries'
import { bundleOf, listNames } from './releases'
import { useJira, useJiraAccount } from './runtime'
import { current as running, sprintSteps } from './sprints'
import { PriorityMark, StatusMark } from './StatusMark'
import { TicketView } from './TicketView'
import './jira.css'

const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'
const empty: Record<JiraView, [string, string]> = {
  mine: ['Nothing on your plate', 'Tickets assigned to you will show up here.'],
  watching: [
    'You’re not watching anything',
    'Open a ticket and press Watch to follow what happens to it.',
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
        <Connected key={account.site + account.id} account={account} active={active} />
      ) : (
        <JiraConnect />
      )}
    </div>
  )
}

function Connected({ account, active }: { account: JiraAccount; active: boolean }) {
  const jira = useJira()
  const { open } = jira.placesFor(account)
  if (jira.reconnecting)
    return <JiraConnect previous={account} cancel={() => jira.setReconnecting(false)} />
  if (open && !open.id)
    return <JiraDirectory key={open.kind} account={account} kind={open.kind} active={active} />
  return (
    <Tickets
      key={open ? open.kind + open.id : 'own'}
      account={account}
      active={active}
      place={open as Required<JiraPlace> | null}
    />
  )
}

function Tickets({
  account,
  active,
  place,
}: {
  account: JiraAccount
  active: boolean
  /** The open board, team or release, instead of one of the person's own lists. */
  place: Required<JiraPlace> | null
}) {
  const jira = useJira()
  const { view, selected, select, search, setSearch, openOnly, setOpenOnly } = jira
  const text = useSettled(search.trim())
  const searching = !!search.trim()
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const before = useRef('')

  const [person, setPerson] = useState(everyone)
  /** Projects of a release whose finished tickets are shown too. */
  const [unfolded, setUnfolded] = useState<string[]>([])
  const [combining, setCombining] = useState(false)
  const bundle =
    place?.kind === 'release' ? bundleOf(jira.bundlesFor(account), place.id) : undefined
  const board = useBoard(place?.kind === 'board' ? place.id : undefined)
  const [sprint, setSprint] = useState(running)
  const sprints = useSprints(board.data && place?.id)
  const steps = board.data ? sprintSteps(board.data, sprints.data) : []
  // A sprint that started or was deleted since gives way to what is going on now.
  const shown =
    steps.find((step) => step.id === sprint) ?? steps.find((step) => step.id === running)
  const listed = useTickets(
    place?.kind === 'board'
      ? { board: place.id, sprints: shown?.sprints ?? [] }
      : place?.kind === 'release'
        ? { release: bundle?.releases ?? [place.id] }
        : place
          ? { team: place.id }
          : { view },
    !searching && (place?.kind !== 'board' || !!board.data),
  )
  const involved = useTickets({ text, openOnly, involved: true }, searching && !!text)
  const everything = useTickets({ text, openOnly }, searching && !!text)
  const results = searching ? [involved, everything] : [listed]
  const main = searching ? everything : listed
  const cause =
    results.find((result) => result.error)?.error ?? (searching ? undefined : board.error)
  const failure: JiraError | null = cause ? jiraError(cause) : null
  const seen = jira.seenFor(account)
  const now = Date.now()
  const loaded = searching ? !!text && !!involved.tickets && !!everything.tickets : !!listed.tickets
  const people = place && !searching ? peopleChoices(listed.tickets ?? []) : []
  // Someone whose last ticket left the list can't keep the rest hidden.
  const chosen = people.some((choice) => choice.value === person) ? person : everyone
  const columns = place?.kind === 'board' && !searching
  const release =
    place?.kind === 'release' && !searching ? (bundle?.releases ?? [place.id]) : undefined
  const missing = (release && listed.data?.pages[0]?.missing) || []
  const parts =
    release && loaded
      ? groupRelease(ofPerson(listed.tickets ?? [], chosen), release, unfolded, selected, now)
      : []
  const groups: JiraGroup[] = !loaded
    ? []
    : searching
      ? groupResults(involved.tickets ?? [], everything.tickets ?? [])
      : columns
        ? groupBoard(board.data!, ofPerson(listed.tickets ?? [], chosen))
        : release
          ? parts
          : place
            ? groupTeam(ofPerson(listed.tickets ?? [], chosen), now)
            : groupTickets(view, listed.tickets ?? [], now)
  const tickets = groups.flatMap((group) => group.tickets)
  /** Finished tickets can be folded away, which doesn't make the list empty. */
  const filled = tickets.length > 0 || parts.length > 0
  const fetching = results.some((result) => result.isFetching)
  const title = searching
    ? 'Search'
    : (place?.name ?? jiraViews.find((item) => item.id === view)!.label)
  const whole = !searching && loaded && !listed.hasNextPage
  const subtitle = columns ? (
    // Its place is kept while loading, so the board doesn't move down when it arrives.
    shown ? (
      <JiraSprints
        steps={steps}
        step={shown}
        go={setSprint}
        tickets={loaded ? listed.tickets : undefined}
        now={now}
        failed={sprints.isError}
        loading={sprints.isPending}
        retry={() => void sprints.refetch()}
      />
    ) : (
      '\u00a0'
    )
  ) : release ? (
    // Without room for one line it breaks between the parts, not inside "1 late".
    (loaded &&
      releaseSummary(listed.tickets ?? [], release, whole, now)
        .split(' · ')
        .map((part) => part.replaceAll(' ', '\u00a0'))
        .join(' · ')) ||
    '\u00a0'
  ) : whole && (place || view === 'mine') ? (
    digest(listed.tickets ?? [], now)
  ) : undefined

  const nothing = !place
    ? empty[view]
    : columns
      ? shown && shown.id !== running
        ? ['Nothing in this sprint', 'Tickets planned for it in Jira will show up here.']
        : ['This board is empty', 'Its unfinished and recently finished tickets show up here.']
      : place.kind === 'release'
        ? ['Nothing in this release', 'Tickets with this fix version in Jira will show up here.']
        : ['Nothing going on', 'This team has no open or recently finished tickets.']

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
      } else if (key === 'r') {
        event.preventDefault()
        if (!event.repeat) jira.refreshNow()
      } else if (columns && shown && (key === '[' || key === ']')) {
        event.preventDefault()
        const next = steps[steps.indexOf(shown) + (key === ']' ? 1 : -1)]
        if (next) setSprint(next.id)
      } else {
        const action = {
          s: 'status',
          w: 'watch',
          o: 'open',
          u: 'copy',
          i: 'assign',
          c: 'comment',
          l: 'link',
          t: 'label',
          b: 'branch',
        }[key]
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
        // Unfolding from columns, the ticket would otherwise end up at the very edge.
        ?.scrollIntoView({ block: columns && !before.current ? 'center' : 'nearest' })
    before.current = selected
  }, [selected, columns])

  return (
    <div
      ref={root}
      className="jira-split"
      data-open={!!selected || undefined}
      data-columns={columns || undefined}
    >
      <section aria-label={title} className="jira-list">
        <ScreenHeader title={title} subtitle={subtitle} bordered={false}>
          <JiraRefresh updatedAt={main.dataUpdatedAt} fetching={fetching}>
            {release && (
              <IconButton
                label={bundle ? 'Change combined releases' : 'Combine with other releases'}
                aria-pressed={!!bundle}
                className="jira-watch"
                onClick={() => setCombining(true)}
              >
                <Layers size={15} aria-hidden />
              </IconButton>
            )}
            {place && !searching && <JiraStar account={account} place={place} />}
          </JiraRefresh>
        </ScreenHeader>
        <div className="jira-tools">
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
          {people.length > 2 && (
            <Select
              aria-label="Whose tickets"
              className="jira-person"
              value={chosen}
              options={people}
              onValueChange={setPerson}
            />
          )}
        </div>
        {failure && (
          <Notice
            layout="bar"
            tone={failure.kind === 'network' ? 'warning' : 'error'}
            action={
              failure.kind === 'signIn'
                ? { label: 'Reconnect', run: () => jira.setReconnecting(true) }
                : {
                    label: 'Try again',
                    run: () => {
                      if (columns && board.error) void board.refetch()
                      else results.forEach((result) => void result.refetch())
                    },
                  }
            }
          >
            {failure.message}
          </Notice>
        )}
        {missing.length > 0 && (
          <Notice
            layout="bar"
            tone="warning"
            action={{ label: 'Change', run: () => setCombining(true) }}
          >
            {listNames(missing)} {missing.length > 1 ? 'were' : 'was'} renamed or removed in Jira.
            The rest is shown.
          </Notice>
        )}
        <div
          ref={list}
          className="jira-rows"
          onKeyDown={(event) => {
            const focused = document.activeElement as HTMLElement
            const sideways = event.key === 'ArrowLeft' || event.key === 'ArrowRight'
            if (sideways && columns && !selected && focused.dataset.ticket) {
              const lists = [...event.currentTarget.querySelectorAll('ul')].filter(
                (column) => column.children.length,
              )
              const from = lists.findIndex((column) => column.contains(focused))
              const to = lists[from + (event.key === 'ArrowRight' ? 1 : -1)]
              const row = [...lists[from]!.children].findIndex((item) => item.contains(focused))
              event.preventDefault()
              to?.children[Math.min(row, to.children.length - 1)]
                ?.querySelector<HTMLElement>('[data-ticket]')
                ?.focus()
              return
            }
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
            const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-ticket]')]
            const index = rows.indexOf(focused)
            if (index < 0) return
            event.preventDefault()
            rows[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
          }}
        >
          {!loaded
            ? !failure && <MailListLoading label="Loading tickets" />
            : !filled && (
                <EmptyState
                  icon={searching ? Search : Ticket}
                  title={searching ? 'No matching tickets' : nothing[0]}
                  description={
                    searching
                      ? openOnly
                        ? 'Finished tickets are hidden.'
                        : 'Try fewer words, or the ticket’s key.'
                      : nothing[1]
                  }
                >
                  {searching && openOnly && (
                    <Button size="small" onClick={() => setOpenOnly(false)}>
                      Show finished too
                    </Button>
                  )}
                </EmptyState>
              )}
          <div className="jira-groups">
            {(filled ? groups : []).map((group) => {
              const part = parts.find((part) => part === group)
              return (
                <section
                  key={group.id}
                  data-empty={(!part && !group.tickets.length) || undefined}
                  aria-labelledby={`jira-group-${group.id}`}
                >
                  <h3 id={`jira-group-${group.id}`}>
                    {group.label}{' '}
                    <span>
                      {part ? `${part.done} of ${part.total} done` : group.tickets.length}
                    </span>
                    {part && (
                      <>
                        <i className="jira-progress" aria-hidden>
                          <i style={{ width: `${(part.done / part.total) * 100}%` }} />
                        </i>
                        {part.note && <span className="jira-part-note">{part.note}</span>}
                      </>
                    )}
                  </h3>
                  <ul>
                    {group.tickets.map((ticket) => (
                      <TicketRow
                        key={ticket.key}
                        ticket={ticket}
                        now={now}
                        unseen={isUnseen(ticket, seen)}
                        shared={!!place && !searching}
                        showStatus={
                          !columns ||
                          group.id === 'others' ||
                          new Set(group.tickets.map((item) => item.status.name)).size > 1
                        }
                        current={ticket.key === selected}
                        open={() => select(ticket.key)}
                      />
                    ))}
                  </ul>
                  {part && (part.folded > 0 || unfolded.includes(part.id)) && (
                    <button
                      type="button"
                      className="jira-fold"
                      aria-expanded={!part.folded}
                      onClick={() =>
                        setUnfolded(
                          part.folded
                            ? [...unfolded, part.id]
                            : unfolded.filter((id) => id !== part.id),
                        )
                      }
                    >
                      {part.folded ? `Show ${part.folded} done` : 'Hide done'}
                    </button>
                  )}
                </section>
              )
            })}
          </div>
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
      {combining && place && (
        <JiraCombine account={account} offered={[place.id]} close={() => setCombining(false)} />
      )}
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
  shared = false,
  showStatus = true,
  current,
  open,
}: {
  ticket: JiraTicket
  now: number
  unseen: boolean
  /** In a list of several people's tickets, where the person's own need a name too. */
  shared?: boolean
  /** Off where the board column already says it. */
  showStatus?: boolean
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
            {showStatus && <span className="truncate">{ticket.status.name}</span>}
            {(!ticket.assignee?.me || shared) && (
              <span className="truncate">
                {ticket.assignee?.me ? 'You' : (ticket.assignee?.name ?? 'Unassigned')}
              </span>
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
