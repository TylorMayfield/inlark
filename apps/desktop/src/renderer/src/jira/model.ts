import type {
  JiraAttachment,
  JiraBoard,
  JiraError,
  JiraPlace,
  JiraRelease,
  JiraReleaseName,
  JiraTicket,
  JiraView,
} from './contracts'

export type JiraGroup = { id: string; label: string; tickets: JiraTicket[] }
/** One project's part of a release. Its finished tickets are folded away until asked for. */
export type JiraReleaseGroup = JiraGroup & {
  done: number
  total: number
  folded: number
  /** Where this project differs from the release as a whole. */
  note: string
}
export type JiraSeen = {
  /** Anything that changed before inlark first looked counts as already read. */
  since: number
  tickets: Record<string, number>
}

const day = 86_400_000
/** Days are compared by the calendar, so a ticket due today isn't overdue at noon. */
const midnight = (time: number) => new Date(time).setHours(0, 0, 0, 0)
const dueDay = (due: string) => {
  const [year, month, date] = due.split('-').map(Number)
  return new Date(year!, month! - 1, date).getTime()
}

export type JiraDue = { label: string; tone: 'late' | 'soon' | 'later' }
/** When a ticket is due, in the words people use. Finished tickets have no deadline left. */
export function dueLabel(ticket: Pick<JiraTicket, 'due' | 'status'>, now: number): JiraDue | null {
  if (!ticket.due || ticket.status.stage === 'done') return null
  const due = dueDay(ticket.due)
  if (!Number.isFinite(due)) return null
  const days = Math.round((due - midnight(now)) / day)
  if (days < -1) return { label: `${-days} days late`, tone: 'late' }
  if (days === -1) return { label: 'Due yesterday', tone: 'late' }
  if (days === 0) return { label: 'Due today', tone: 'soon' }
  if (days === 1) return { label: 'Due tomorrow', tone: 'soon' }
  const date = new Date(due)
  return {
    label:
      'Due ' +
      (days < 7
        ? date.toLocaleDateString(undefined, { weekday: 'long' })
        : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })),
    tone: days < 3 ? 'soon' : 'later',
  }
}

export function priorityLevel(priority: string | null): 'urgent' | 'high' | null {
  if (!priority) return null
  if (/^(highest|critical|blocker|urgent|p[01])\b/i.test(priority)) return 'urgent'
  if (/^(high|major|p2)\b/i.test(priority)) return 'high'
  return null
}

/** Deadlines that are close come first, the most pressing one on top. */
function pressing(tickets: JiraTicket[], now: number) {
  const rank = (ticket: JiraTicket) => {
    const due = dueLabel(ticket, now)
    return due && due.tone !== 'later' ? dueDay(ticket.due!) : Infinity
  }
  return tickets
    .map((ticket, index) => ({ ticket, index, rank: rank(ticket) }))
    .sort((a, b) => (a.rank === b.rank ? a.index - b.index : a.rank - b.rank))
    .map(({ ticket }) => ticket)
}

function byStage(tickets: JiraTicket[], now: number): JiraGroup[] {
  const at = (stage: JiraTicket['status']['stage']) =>
    tickets.filter((ticket) => ticket.status.stage === stage)
  return [
    { id: 'active', label: 'In progress', tickets: pressing(at('active'), now) },
    { id: 'todo', label: 'To do', tickets: pressing(at('todo'), now) },
    { id: 'done', label: 'Recently done', tickets: at('done') },
  ]
}

function byChange(tickets: JiraTicket[], now: number): JiraGroup[] {
  const today = midnight(now)
  const groups: JiraGroup[] = [
    { id: 'today', label: 'Today', tickets: [] },
    { id: 'yesterday', label: 'Yesterday', tickets: [] },
    { id: 'week', label: 'Past week', tickets: [] },
    { id: 'older', label: 'Older', tickets: [] },
  ]
  for (const ticket of tickets) {
    const updated = Date.parse(ticket.updated)
    groups[
      updated >= today
        ? 0
        : updated >= midnight(today - 1)
          ? 1
          : updated >= midnight(today - 6 * day)
            ? 2
            : 3
    ]!.tickets.push(ticket)
  }
  return groups
}

/** My own tickets read as a plan; the ones I follow read as news. */
export const groupTickets = (view: JiraView, tickets: JiraTicket[], now: number) =>
  (view === 'watching' ? byChange(tickets, now) : byStage(tickets, now)).filter(
    (group) => group.tickets.length,
  )

/** A team's work by progress, like the person's own. */
export const groupTeam = (tickets: JiraTicket[], now: number) =>
  byStage(tickets, now).filter((group) => group.tickets.length)

/** The board's own columns, empty ones included, with tickets in the order Jira ranks them. */
export function groupBoard({ columns }: JiraBoard, tickets: JiraTicket[]): JiraGroup[] {
  if (!columns.length)
    return [
      { id: 'todo', label: 'To do', stage: 'todo' },
      { id: 'active', label: 'In progress', stage: 'active' },
      { id: 'done', label: 'Done', stage: 'done' },
    ].map(({ id, label, stage }) => ({
      id,
      label,
      tickets: tickets.filter((ticket) => ticket.status.stage === stage),
    }))
  const placed = new Set(columns.flatMap((column) => column.statuses))
  const others = tickets.filter((ticket) => !placed.has(ticket.status.id ?? ''))
  return [
    ...columns.map((column, index) => ({
      id: `column-${index}`,
      label: column.name,
      tickets: tickets.filter((ticket) => column.statuses.includes(ticket.status.id ?? '')),
    })),
    // A ticket can move to a status the board doesn't show. It stays findable here.
    ...(others.length ? [{ id: 'others', label: 'Not on the board', tickets: others }] : []),
  ]
}

/** What the running sprint is called, when it ends and how far along it is. */
export function sprintSummary({ sprints }: JiraBoard, tickets: JiraTicket[], now: number) {
  if (!sprints.length) return ''
  const end = sprints.length === 1 && sprints[0]!.end ? Date.parse(sprints[0]!.end) : NaN
  const days = Math.round((midnight(end) - midnight(now)) / day)
  const ends = !Number.isFinite(days)
    ? ''
    : days < 0
      ? days === -1
        ? 'ended yesterday'
        : `ended ${-days} days ago`
      : days === 0
        ? 'ends today'
        : days === 1
          ? 'ends tomorrow'
          : `${days} days left`
  const done = tickets.filter((ticket) => ticket.status.stage === 'done').length
  const names = sprints.map((sprint) => sprint.name).join(', ')
  return [
    // Some teams write a whole goal here. The days and progress after it matter more.
    names.length > 36 ? `${names.slice(0, 35).trimEnd()}…` : names,
    ends,
    tickets.length && `${done} of ${tickets.length} done`,
  ]
    .filter(Boolean)
    .join(' · ')
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const releaseOf = (tickets: JiraTicket[], name: string) => {
  const parts = tickets.flatMap((ticket) =>
    ticket.releases.filter((release) => sameName(release.name, name)),
  )
  const ahead = parts.filter((release) => !release.released)
  const dates = (ahead.length ? ahead : parts).flatMap(({ date }) => date ?? []).sort()
  return {
    released: parts.length > 0 && !ahead.length,
    date: (ahead.length ? dates[0] : dates.at(-1)) ?? null,
  }
}

/** When a release goes out, or did. */
export function releaseDay({ date, released }: Omit<JiraRelease, 'name'>, now: number) {
  const time = date ? dueDay(date) : NaN
  if (!Number.isFinite(time)) return released ? 'Released' : ''
  const days = Math.round((time - midnight(now)) / day)
  const shown = new Date(time).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(new Date(time).getFullYear() !== new Date(now).getFullYear() && { year: 'numeric' }),
  })
  if (released) return `Released ${shown}`
  if (days < 0) return `Was due ${shown}`
  if (days === 0) return 'Due today'
  if (days === 1) return 'Due tomorrow'
  return `Due ${shown}`
}

/** How far along a release is, over all its projects. */
export function releaseSummary(tickets: JiraTicket[], name: string, whole: boolean, now: number) {
  const done = tickets.filter((ticket) => ticket.status.stage === 'done').length
  const late = tickets.filter((ticket) => dueLabel(ticket, now)?.tone === 'late').length
  return [
    releaseDay(releaseOf(tickets, name), now),
    tickets.length &&
      (whole
        ? `${done} of ${tickets.length} done`
        : `${done} of the latest ${tickets.length} done`),
    late && `${late} late`,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** A release by project, those with work left first. `keep` stays visible once it is done. */
export function groupRelease(
  tickets: JiraTicket[],
  name: string,
  unfolded: string[],
  keep: string,
  now: number,
): JiraReleaseGroup[] {
  const projects = new Map<string, JiraTicket[]>()
  for (const ticket of tickets) {
    const id = ticket.key.slice(0, ticket.key.lastIndexOf('-'))
    projects.set(id, [...(projects.get(id) ?? []), ticket])
  }
  const whole = releaseDay(releaseOf(tickets, name), now)
  return [...projects]
    .map(([id, all]) => {
      const [active, todo, done] = byStage(all, now).map((group) => group.tickets) as [
        JiraTicket[],
        JiraTicket[],
        JiraTicket[],
      ]
      const shown = unfolded.includes(id) ? done : done.filter((ticket) => ticket.key === keep)
      const own = releaseDay(releaseOf(all, name), now)
      return {
        id,
        label: all[0]!.project || id,
        tickets: [...active, ...todo, ...shown],
        done: done.length,
        total: all.length,
        folded: done.length - shown.length,
        note: own === whole ? '' : own,
      }
    })
    .sort(
      (a, b) =>
        Number(a.done === a.total) - Number(b.done === b.total) || a.label.localeCompare(b.label),
    )
}

/** Releases to pick from: what is coming up by date, then what went out lately. */
export function releaseSections(releases: JiraReleaseName[], now: number) {
  const byDate = (direction: 1 | -1) => (a: JiraReleaseName, b: JiraReleaseName) =>
    Number(!a.date) - Number(!b.date) ||
    direction * (a.date ?? '').localeCompare(b.date ?? '') ||
    a.name.localeCompare(b.name, undefined, { numeric: true })
  const coming = releases.filter((release) => !release.released).sort(byDate(1))
  return {
    mine: coming.filter((release) => release.mine),
    others: coming.filter((release) => !release.mine),
    // Old releases also turn up when one of their tickets is edited.
    out: releases
      .filter(({ released, date }) => released && date && now - dueDay(date) < 90 * day)
      .sort(byDate(-1)),
  }
}

export const everyone = 'everyone'
export const nobody = 'nobody'
/** The people whose tickets are on screen, the person themself first. */
export function peopleChoices(tickets: JiraTicket[]) {
  const people = new Map<string, { value: string; label: string; me: boolean }>()
  for (const { assignee } of tickets)
    if (assignee)
      people.set(assignee.id, {
        value: assignee.id,
        label: assignee.me ? 'Me' : assignee.name,
        me: assignee.me,
      })
  return [
    { value: everyone, label: 'Everyone' },
    ...[...people.values()]
      .sort((a, b) => Number(b.me) - Number(a.me) || a.label.localeCompare(b.label))
      .map(({ value, label }) => ({ value, label })),
    ...(tickets.some((ticket) => !ticket.assignee) ? [{ value: nobody, label: 'Unassigned' }] : []),
  ]
}
export const ofPerson = (tickets: JiraTicket[], person: string) =>
  person === everyone
    ? tickets
    : tickets.filter((ticket) => (ticket.assignee?.id ?? nobody) === person)

/** The projects the person's tickets are in, busiest first. */
export function projectsOf(tickets: Pick<JiraTicket, 'key'>[], limit = 4) {
  const counts = new Map<string, number>()
  for (const { key } of tickets) {
    const project = key.slice(0, key.lastIndexOf('-'))
    counts.set(project, (counts.get(project) ?? 0) + 1)
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([project]) => project)
}

/** Which board, team or release is open, and those kept in the sidebar. */
export type JiraPlaces = { open: JiraPlace | null; starred: Required<JiraPlace>[] }
const isPlace = (place: unknown): place is JiraPlace => {
  const { kind, id, name } = (place ?? {}) as Record<string, unknown>
  return (
    (kind === 'board' || kind === 'team' || kind === 'release') &&
    typeof name === 'string' &&
    (id === undefined || typeof id === 'string')
  )
}
export function savedPlaces(saved: string | null): JiraPlaces {
  try {
    const { open, starred } = JSON.parse(saved ?? '') as JiraPlaces
    return {
      open: isPlace(open) ? open : null,
      starred: (Array.isArray(starred) ? starred : []).filter(
        (place): place is Required<JiraPlace> => isPlace(place) && !!place.id,
      ),
    }
  } catch {
    return { open: null, starred: [] }
  }
}
export const samePlace = (a: JiraPlace | null, b: JiraPlace | null) =>
  a?.kind === b?.kind && a?.id === b?.id
export const toggleStar = (places: JiraPlaces, place: Required<JiraPlace>): JiraPlaces => ({
  ...places,
  starred: places.starred.some((other) => samePlace(other, place))
    ? places.starred.filter((other) => !samePlace(other, place))
    : [...places.starred, place],
})

/** Search results with the person's own tickets on top. */
export function groupResults(involved: JiraTicket[], all: JiraTicket[]): JiraGroup[] {
  const mine = new Set(involved.map((ticket) => ticket.key))
  return [
    { id: 'involved', label: 'Yours', tickets: involved },
    {
      id: 'others',
      label: involved.length ? 'Everything else' : 'All tickets',
      tickets: all.filter((ticket) => !mine.has(ticket.key)),
    },
  ].filter((group) => group.tickets.length)
}

export function isUnseen(ticket: Pick<JiraTicket, 'key' | 'updated'>, seen: JiraSeen) {
  const updated = Date.parse(ticket.updated)
  return updated > (seen.tickets[ticket.key] ?? seen.since)
}

const seenLimit = 1000
export function markSeen(seen: JiraSeen, ticket: Pick<JiraTicket, 'key' | 'updated'>): JiraSeen {
  if (!isUnseen(ticket, seen)) return seen
  const tickets = { ...seen.tickets, [ticket.key]: Date.parse(ticket.updated) }
  const entries = Object.entries(tickets)
  if (entries.length <= seenLimit) return { ...seen, tickets }
  return {
    ...seen,
    tickets: Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).slice(0, seenLimit)),
  }
}

/** One line that sums up the person's own work. */
export function digest(tickets: JiraTicket[], now: number) {
  const count = (stage: string) => tickets.filter((ticket) => ticket.status.stage === stage).length
  const late = tickets.filter((ticket) => dueLabel(ticket, now)?.tone === 'late').length
  const today = tickets.filter((ticket) => dueLabel(ticket, now)?.label === 'Due today').length
  return [
    count('active') && `${count('active')} in progress`,
    count('todo') && `${count('todo')} to do`,
    late && `${late} late`,
    today && `${today} due today`,
  ]
    .filter(Boolean)
    .join(' · ')
}

export function jiraError(cause: unknown): JiraError {
  if (cause && typeof cause === 'object' && 'kind' in cause && 'message' in cause)
    return cause as JiraError
  return { kind: 'other', message: 'Something went wrong with Jira. Try again.' }
}

/** How the connection is doing, in the words Settings shows. */
export function jiraHealth(
  account: unknown,
  failure: unknown,
  checking: boolean,
): { tone: 'ready' | 'problem' | 'neutral'; label: string } {
  if (failure)
    return {
      tone: 'problem',
      label: jiraError(failure).kind === 'signIn' ? 'Needs a new key' : 'Can’t connect',
    }
  if (checking) return { tone: 'neutral', label: 'Checking…' }
  return account
    ? { tone: 'ready', label: 'Connected' }
    : { tone: 'neutral', label: 'Not connected' }
}

/**
 * The attachment a picture in the text stands for. Jira names it by an id of its own, so the
 * file name decides when only one file has it. Otherwise `lookUp` lists the files to ask about.
 */
export function findMedia(
  attrs: Record<string, unknown>,
  attachments: JiraAttachment[],
): { file?: JiraAttachment; lookUp: JiraAttachment[] } {
  const named = attachments.filter((file) => file.name === attrs.alt)
  if (named.length === 1) return { file: named[0], lookUp: [] }
  if (typeof attrs.id !== 'string' || !attrs.id) return { lookUp: [] }
  return { lookUp: named.length ? named : attachments }
}

const maxPictureHeight = 440
/** The space a picture will take, so the text below doesn't move when it arrives. */
export function pictureSize(attrs: Record<string, unknown>, shownWidth?: unknown) {
  const width = Number(attrs.width)
  const height = Number(attrs.height)
  if (!(width > 0 && height > 0 && Number.isFinite(width / height))) return null
  const wanted = Number(shownWidth) > 0 ? Number(shownWidth) : width
  return {
    width: Math.max(1, Math.round(Math.min(wanted, (maxPictureHeight * width) / height))),
    ratio: `${width} / ${height}`,
  }
}

/** `every` is in minutes; 0 leaves refreshing to the person. */
export type JiraRefresh = { every: number; onReturn: boolean }
export const refreshChoices = [
  { every: 1, label: 'Every minute' },
  { every: 2, label: 'Every 2 minutes' },
  { every: 5, label: 'Every 5 minutes' },
  { every: 15, label: 'Every 15 minutes' },
  { every: 30, label: 'Every 30 minutes' },
  { every: 0, label: 'Only when I refresh' },
]

export function savedRefresh(saved: string | null): JiraRefresh {
  try {
    const { every, onReturn } = JSON.parse(saved ?? '') as JiraRefresh
    if (refreshChoices.some((choice) => choice.every === every))
      return { every, onReturn: onReturn !== false }
  } catch {
    // The usual choice below.
  }
  return { every: 2, onReturn: true }
}

/** Going back and forth quickly doesn't ask Jira again each time. */
export const isOldOnReturn = (updatedAt: number, now: number) => now - updatedAt > 30_000

/** How live data in the Jira tab follows the person's choice. */
export function refreshOptions({ every, onReturn }: JiraRefresh) {
  return {
    staleTime: every ? every * 60_000 : Infinity,
    refetchInterval: every ? every * 60_000 : (false as const),
    refetchOnMount: ({ state }: { state: { dataUpdatedAt: number } }) =>
      onReturn && isOldOnReturn(state.dataUpdatedAt, Date.now()) ? ('always' as const) : true,
    // The Jira screen handles this itself: the library only notices a fully hidden window.
    refetchOnWindowFocus: false,
  }
}

export function updatedLabel(updatedAt: number, now: number) {
  const minutes = Math.floor((now - updatedAt) / 60_000)
  if (minutes < 1) return 'Updated just now'
  if (minutes < 60) return `Updated ${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? `Updated ${hours} hr ago` : 'Updated over a day ago'
}

/** Labels can't hold spaces, so a typed one becomes a dash where the person can see it. */
export const labelText = (text: string) => text.replace(/^\s+/, '').replace(/\s+/g, '-')

/** What to offer while a label is typed: known ones first, then the typed one if it is new. */
export function labelChoices(typed: string, known: string[], current: string[]) {
  const text = typed.replace(/-+$/, '')
  const match = text.toLowerCase()
  const choices = known
    .filter((label) => label.toLowerCase().includes(match) && !current.includes(label))
    .slice(0, 8)
    .map((label) => ({ label, isNew: false }))
  if (text && !known.includes(text) && !current.includes(text))
    choices.push({ label: text, isNew: true })
  return choices
}

/** The ticket a link points to, when it is on the connected site. */
export function linkedTicket(url: string, site: string) {
  try {
    const { protocol, host, pathname } = new URL(url)
    if (protocol !== 'https:' || host !== site) return null
    return /^\/browse\/([A-Z][A-Z0-9_]+-\d+)\/?$/.exec(pathname)?.[1] ?? null
  } catch {
    return null
  }
}
