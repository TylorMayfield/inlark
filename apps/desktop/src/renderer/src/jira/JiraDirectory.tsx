import { Button, EmptyState, Notice } from '@inlark/ui'
import { Kanban, Package, Search, Users, X } from '@inlark/ui/icons'
import { useEffect, useMemo, useRef, useState } from 'react'
import { MailListLoading } from '../LoadingStates'
import { ScreenHeader } from '../ScreenHeader'
import type { JiraAccount, JiraPlace, JiraReleaseName } from './contracts'
import { JiraStar } from './JiraStar'
import { jiraError, projectsOf, releaseDay, releaseSections } from './model'
import {
  useBoards,
  useProjectBoards,
  useReleaseNames,
  useReleases,
  useSettled,
  useTeams,
  useTickets,
} from './queries'
import { useJira } from './runtime'

type Entry = { place: Required<JiraPlace>; about?: string | null }
type Section = { id: string; label: string; entries: Entry[] }

/** Every board, team or release, those close to the person first. */
export function JiraDirectory({
  account,
  kind,
  active,
}: {
  account: JiraAccount
  kind: JiraPlace['kind']
  active: boolean
}) {
  const List = { board: Boards, team: Teams, release: Releases }[kind]
  return <List account={account} active={active} />
}

function Boards({ account, active }: { account: JiraAccount; active: boolean }) {
  const [typed, setTyped] = useState('')
  const text = useSettled(typed.trim())
  const all = useBoards(text)
  const mine = useTickets({ view: 'mine' }, true)
  // Without the person's tickets the full list still works.
  const projects = useMemo(
    () => (mine.tickets ? projectsOf(mine.tickets) : mine.error ? [] : undefined),
    [mine.tickets, mine.error],
  )
  const near = useProjectBoards(projects)
  const entry = (board: { id: string; name: string; project: string | null }): Entry => ({
    place: { kind: 'board', id: board.id, name: board.name },
    about: board.project,
  })
  const close = typed.trim() ? [] : [...new Map(near?.map((board) => [board.id, board])).values()]
  const known = new Set(close.map((board) => board.id))
  return (
    <Directory
      account={account}
      active={active}
      title="Boards"
      find="Find a board"
      icon={Kanban}
      typed={typed}
      setTyped={setTyped}
      loaded={!!all.boards && (!!near || !!typed.trim())}
      failure={all.error}
      retry={() => void all.refetch()}
      sections={[
        { id: 'near', label: 'In your projects', entries: close.map(entry) },
        {
          id: 'all',
          label: typed.trim()
            ? 'Matching boards'
            : close.length
              ? 'All other boards'
              : 'All boards',
          entries: (all.boards ?? []).filter((board) => !known.has(board.id)).map(entry),
        },
      ]}
      nothing={['No boards yet', 'Boards you can open in Jira will show up here.']}
      more={
        all.hasNextPage
          ? { loading: all.isFetchingNextPage, load: () => void all.fetchNextPage() }
          : undefined
      }
    />
  )
}

function Teams({ account, active }: { account: JiraAccount; active: boolean }) {
  const [typed, setTyped] = useState('')
  const teams = useTeams()
  const match = typed.trim().toLowerCase()
  const found = (teams.data ?? []).filter((team) => team.name.toLowerCase().includes(match))
  const entries = (mine: boolean) =>
    found
      .filter((team) => team.mine === mine)
      .map(({ id, name }): Entry => ({ place: { kind: 'team', id, name } }))
  return (
    <Directory
      account={account}
      active={active}
      title="Teams"
      subtitle="Teams named on recent tickets"
      find="Find a team"
      icon={Users}
      typed={typed}
      setTyped={setTyped}
      loaded={!!teams.data}
      failure={teams.error}
      retry={() => void teams.refetch()}
      sections={[
        { id: 'near', label: 'On your tickets', entries: entries(true) },
        {
          id: 'all',
          label: entries(true).length ? 'Other teams' : 'All teams',
          entries: entries(false),
        },
      ]}
      nothing={['No teams found', 'A team shows up here once a ticket has it in its Team field.']}
    />
  )
}

function Releases({ account, active }: { account: JiraAccount; active: boolean }) {
  const [typed, setTyped] = useState('')
  const text = useSettled(typed.trim())
  const releases = useReleases()
  const names = useReleaseNames(text)
  const now = Date.now()
  const match = typed.trim().toLowerCase()
  const known = releases.data ?? []
  const { mine, others, out } = releaseSections(
    known.filter(
      ({ name, projects }) =>
        name.toLowerCase().includes(match) ||
        projects.some((project) => project.toLowerCase().includes(match)),
    ),
    now,
  )
  const listed = new Set([...mine, ...others, ...out].map(({ name }) => name))
  const entry = (release: JiraReleaseName): Entry => ({
    place: { kind: 'release', id: release.name, name: release.name },
    about: [
      release.projects.length > 2
        ? `${release.projects.length} projects`
        : release.projects.join(', '),
      releaseDay(release, now),
    ]
      .filter(Boolean)
      .join(' · '),
  })
  return (
    <Directory
      account={account}
      active={active}
      title="Releases"
      subtitle="Projects that use the same release name are shown together"
      find="Find a release or project"
      icon={Package}
      typed={typed}
      setTyped={setTyped}
      loaded={!!releases.data && !(match && !listed.size && names.isLoading)}
      failure={releases.error}
      retry={() => void releases.refetch()}
      sections={[
        { id: 'mine', label: 'With your tickets', entries: mine.map(entry) },
        {
          id: 'others',
          label: mine.length ? 'Also coming up' : 'Coming up',
          entries: others.map(entry),
        },
        { id: 'out', label: 'Recently released', entries: out.map(entry) },
        {
          id: 'names',
          label: 'More matches',
          entries: match
            ? [...new Set(names.data)]
                .filter((name) => !listed.has(name) && name.toLowerCase().includes(match))
                .map((name): Entry => ({ place: { kind: 'release', id: name, name } }))
            : [],
        },
      ]}
      nothing={[
        'No releases yet',
        'A release shows up here once a ticket has it as its fix version in Jira.',
      ]}
    />
  )
}

function Directory({
  account,
  active,
  title,
  subtitle,
  find,
  icon: Icon,
  typed,
  setTyped,
  loaded,
  failure,
  retry,
  sections,
  nothing,
  more,
}: {
  account: JiraAccount
  active: boolean
  title: string
  subtitle?: string
  find: string
  icon: typeof Kanban
  typed: string
  setTyped: (text: string) => void
  loaded: boolean
  failure: unknown
  retry: () => void
  sections: Section[]
  nothing: [string, string]
  more?: { loading: boolean; load: () => void }
}) {
  const jira = useJira()
  const field = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const shown = sections.filter((section) => section.entries.length)
  const error = failure ? jiraError(failure) : null
  const open = (place: Required<JiraPlace>) => jira.setPlace(account, place)

  useEffect(() => {
    if (!active) return
    const listener = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey) return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('dialog, [role="dialog"], [role="menu"], [role="listbox"]')) return
      const key = event.key.toLowerCase()
      const typing = !!target?.closest('input, textarea, select, [contenteditable]')
      if (event.metaKey || event.ctrlKey ? key !== 'k' && key !== 'f' : key !== '/' || typing)
        return
      event.preventDefault()
      field.current?.focus()
      field.current?.select()
    }
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [active])

  return (
    <section aria-label={title} className="jira-directory">
      <ScreenHeader title={title} subtitle={subtitle} bordered={false} />
      <form
        role="search"
        className="jira-search"
        onSubmit={(event) => {
          event.preventDefault()
          const first = shown[0]?.entries[0]
          if (first && typed.trim()) open(first.place)
        }}
      >
        <Search size={14} aria-hidden />
        <input
          ref={field}
          type="text"
          aria-label={find}
          placeholder={find}
          value={typed}
          maxLength={200}
          spellCheck={false}
          onChange={(event) => setTyped(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              if (typed) setTyped('')
              else event.currentTarget.blur()
            } else if (event.key === 'ArrowDown') {
              event.preventDefault()
              list.current?.querySelector<HTMLElement>('[data-place]')?.focus()
            }
          }}
        />
        {typed && (
          <button
            type="button"
            className="jira-clear"
            aria-label="Clear"
            onClick={() => {
              setTyped('')
              field.current?.focus()
            }}
          >
            <X size={14} aria-hidden />
          </button>
        )}
      </form>
      {error && (
        <Notice
          layout="bar"
          tone={error.kind === 'network' ? 'warning' : 'error'}
          action={
            error.kind === 'signIn'
              ? { label: 'Reconnect', run: () => jira.setReconnecting(true) }
              : { label: 'Try again', run: retry }
          }
        >
          {error.message}
        </Notice>
      )}
      <div
        ref={list}
        className="jira-rows"
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
          const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-place]')]
          const index = rows.indexOf(document.activeElement as HTMLElement)
          if (index < 0) return
          event.preventDefault()
          rows[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
        }}
      >
        {!loaded
          ? !error && <MailListLoading label={`Loading ${title.toLowerCase()}`} />
          : !shown.length && (
              <EmptyState
                icon={typed.trim() ? Search : Icon}
                title={typed.trim() ? `No match for “${typed.trim()}”` : nothing[0]}
                description={typed.trim() ? 'Try fewer letters.' : nothing[1]}
              />
            )}
        {loaded &&
          shown.map((section) => (
            <section key={section.id} aria-labelledby={`jira-places-${section.id}`}>
              <h3 id={`jira-places-${section.id}`}>{section.label}</h3>
              <ul>
                {section.entries.map(({ place, about }) => (
                  <li key={place.id} className="jira-place">
                    <button type="button" data-place={place.id} onClick={() => open(place)}>
                      <Icon size={15} strokeWidth={1.65} aria-hidden />
                      <span className="truncate">{place.name}</span>
                      {about && about !== place.name && (
                        <span className="jira-place-about">{about}</span>
                      )}
                    </button>
                    <JiraStar account={account} place={place} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        {loaded && more && (
          <Button
            variant="ghost"
            size="small"
            className="mx-auto my-3 flex"
            disabled={more.loading}
            onClick={more.load}
          >
            {more.loading ? 'Loading…' : 'Show more'}
          </Button>
        )}
      </div>
    </section>
  )
}
