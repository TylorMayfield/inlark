import { createElement } from '../apps/desktop/node_modules/react'
import { renderToStaticMarkup } from '../apps/desktop/node_modules/react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { JiraNode, JiraTicket } from '../apps/desktop/src/renderer/src/jira/contracts'
import { hasContent, JiraDocument } from '../apps/desktop/src/renderer/src/jira/JiraDocument'
import {
  digest,
  findMedia,
  dueLabel,
  groupBoard,
  groupRelease,
  groupResults,
  groupTickets,
  isUnseen,
  jiraHealth,
  ofPerson,
  peopleChoices,
  projectsOf,
  releaseDay,
  releaseSections,
  releaseSummary,
  savedPlaces,
  sprintSummary,
  toggleStar,
  labelChoices,
  labelText,
  refreshOptions,
  savedRefresh,
  updatedLabel,
  linkedTicket,
  markSeen,
  pictureSize,
} from '../apps/desktop/src/renderer/src/jira/model'
import { createJiraServices } from '../apps/desktop/src/renderer/src/jira/services'

const now = new Date(2026, 11, 29, 15).getTime()
const at = (day: number, hour = 9) => new Date(2026, 11, day, hour).toISOString()
const ticket = (key: string, change: Partial<JiraTicket> = {}): JiraTicket => ({
  id: key,
  key,
  url: `https://example-team.atlassian.net/browse/${key}`,
  summary: key,
  status: { name: 'To Do', stage: 'todo' },
  kind: 'Task',
  project: 'Shop',
  priority: null,
  assignee: null,
  reporter: null,
  created: at(1),
  updated: at(28),
  due: null,
  watching: false,
  serviceDesk: false,
  releases: [],
  ...change,
})
const active = { name: 'In Review', stage: 'active' } as const
const done = { name: 'Done', stage: 'done' } as const
const outline = (groups: ReturnType<typeof groupTickets>) =>
  groups.map(({ label, tickets }) => [label, tickets.map(({ key }) => key)])

describe('Jira lists', () => {
  it('reads my tickets as a plan, with pressing deadlines first', () => {
    const tickets = [
      ticket('A-1'),
      ticket('A-2', { due: '2026-12-30' }),
      ticket('A-3', { due: '2026-12-20' }),
      ticket('A-4', { due: '2027-03-01' }),
      ticket('A-5', { status: active }),
      ticket('A-6', { status: done, due: '2026-12-01' }),
    ]
    expect(outline(groupTickets('mine', tickets, now))).toEqual([
      ['In progress', ['A-5']],
      ['To do', ['A-3', 'A-2', 'A-1', 'A-4']],
      ['Recently done', ['A-6']],
    ])
    expect(digest(tickets, now)).toBe('1 in progress · 4 to do · 1 late')
  })

  it('reads watched tickets as news, by day', () => {
    const tickets = [
      ticket('A-1', { updated: at(29, 1) }),
      ticket('A-2', { updated: at(28, 23) }),
      ticket('A-3', { updated: at(24) }),
      ticket('A-4', { updated: at(2) }),
    ]
    expect(outline(groupTickets('watching', tickets, now))).toEqual([
      ['Today', ['A-1']],
      ['Yesterday', ['A-2']],
      ['Past week', ['A-3']],
      ['Older', ['A-4']],
    ])
  })

  it('puts my own tickets above other search results, once', () => {
    const mine = ticket('A-1')
    expect(outline(groupResults([mine], [ticket('B-1'), mine]))).toEqual([
      ['Yours', ['A-1']],
      ['Everything else', ['B-1']],
    ])
  })

  it('names deadlines by calendar day', () => {
    const due = (due: string) => dueLabel(ticket('A-1', { due }), now)
    expect(due('2026-12-29')).toEqual({ label: 'Due today', tone: 'soon' })
    expect(due('2026-12-30')?.label).toBe('Due tomorrow')
    expect(due('2026-12-28')).toEqual({ label: 'Due yesterday', tone: 'late' })
    expect(due('2026-12-26')?.label).toBe('3 days late')
    expect(due('2027-02-01')?.tone).toBe('later')
    expect(dueLabel(ticket('A-1', { due: '2026-12-01', status: done }), now)).toBeNull()
  })

  it('marks what changed since the last look, not everything that existed before', () => {
    const start = { since: Date.parse(at(20)), tickets: {} }
    const old = ticket('A-1', { updated: at(19) })
    const news = ticket('A-2', { updated: at(21) })
    expect(isUnseen(old, start)).toBe(false)
    expect(markSeen(start, old)).toBe(start)
    expect(isUnseen(news, start)).toBe(true)
    const seen = markSeen(start, news)
    expect(isUnseen(news, seen)).toBe(false)
    expect(isUnseen({ ...news, updated: at(22) }, seen)).toBe(true)
  })

  it('opens links to tickets on the connected site inside inlark, and only those', () => {
    const site = 'example-team.atlassian.net'
    expect(linkedTicket(`https://${site}/browse/SHOP-12?focusedId=1`, site)).toBe('SHOP-12')
    expect(linkedTicket('https://other.atlassian.net/browse/SHOP-12', site)).toBeNull()
    expect(linkedTicket(`https://${site}/wiki/SHOP-12`, site)).toBeNull()
    expect(linkedTicket('not a link', site)).toBeNull()
  })
})

describe('text written in Jira', () => {
  const show = (...content: JiraNode[]) =>
    renderToStaticMarkup(
      createElement(JiraDocument, {
        body: { type: 'doc', content },
        open: vi.fn(),
        media: (attrs, { inline, width }) =>
          `[${inline ? 'inline' : 'picture'} ${attrs.alt} ${width}]`,
      }),
    )
  const link = (href: string): JiraNode => ({
    type: 'text',
    text: 'here',
    marks: [{ type: 'link', attrs: { href } }],
  })

  it('links only to web pages and never runs markup', () => {
    expect(show(link('https://example.test/a'))).toContain('href="https://example.test/a"')
    for (const href of ['javascript:alert(1)', 'file:///etc/passwd', '/relative'])
      expect(show(link(href))).not.toContain('href')
    expect(show({ type: 'text', text: '<img src=x onerror=alert(1)>' })).not.toContain('<img')
  })

  it('places pictures where the author put them, and never loads one from another site', () => {
    const media = { type: 'media', attrs: { type: 'file', id: 'x', alt: 'a.png' } }
    expect(
      show({ type: 'mediaSingle', attrs: { widthType: 'pixel', width: 300 }, content: [media] }),
    ).toContain('<figure class="jira-figure">[picture a.png 300]</figure>')
    // A percentage is not a width in pixels.
    expect(show({ type: 'mediaSingle', attrs: { width: 50 }, content: [media] })).toContain(
      '[picture a.png undefined]',
    )
    const remote = show({
      type: 'media',
      attrs: { type: 'external', url: 'https://example.test/pixel.png' },
    })
    expect(remote).toContain('href="https://example.test/pixel.png"')
    expect(remote).not.toContain('<img')
  })

  it('finds the attachment behind a picture by name, or asks when the name is not enough', () => {
    const file = (id: string, name: string) => ({ id, name, size: 1, image: true })
    const files = [file('1', 'login.png'), file('2', 'image.png'), file('3', 'image.png')]
    expect(findMedia({ id: 'x', alt: 'login.png' }, files).file?.id).toBe('1')
    expect(findMedia({ id: 'x', alt: 'image.png' }, files)).toEqual({ lookUp: files.slice(1) })
    expect(findMedia({ id: 'x', alt: 'The login screen' }, files)).toEqual({ lookUp: files })
    expect(findMedia({ alt: 'gone.png' }, files)).toEqual({ lookUp: [] })
  })

  it('reserves the right space for a picture before it loads', () => {
    expect(pictureSize({ width: 800, height: 400 })).toEqual({ width: 800, ratio: '800 / 400' })
    expect(pictureSize({ width: 800, height: 400 }, 200)?.width).toBe(200)
    expect(pictureSize({ width: 1000, height: 4400 })?.width).toBe(100)
    expect(pictureSize({})).toBeNull()
    expect(pictureSize({ width: 5, height: 0 })).toBeNull()
  })

  it('keeps the text inside kinds of content it does not know', () => {
    expect(
      show({
        type: 'futureNode',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'kept' }] }],
      }),
    ).toContain('<p>kept</p>')
  })

  it('survives endlessly nested content', () => {
    let node: JiraNode = { type: 'text', text: 'deep' }
    for (let level = 0; level < 500; level++) node = { type: 'blockquote', content: [node] }
    expect(show(node)).not.toContain('deep')
  })

  it('knows an empty description from one that is only a picture', () => {
    expect(hasContent(null)).toBe(false)
    expect(hasContent({ type: 'doc', content: [{ type: 'paragraph' }] })).toBe(false)
    const media = { type: 'mediaSingle', content: [{ type: 'media', attrs: { alt: 'a.png' } }] }
    expect(hasContent({ type: 'doc', content: [media] })).toBe(true)
  })
})

it('refreshes only as often as the person chose', () => {
  expect(savedRefresh(null)).toEqual({ every: 2, onReturn: true })
  expect(savedRefresh('{"every":0.01,"onReturn":false}')).toEqual({ every: 2, onReturn: true })
  expect(savedRefresh('{"every":0,"onReturn":false}')).toEqual({ every: 0, onReturn: false })

  const old = { state: { dataUpdatedAt: Date.now() - 10 * 60_000 } }
  const recent = { state: { dataUpdatedAt: Date.now() - 5_000 } }
  const manual = refreshOptions({ every: 0, onReturn: false })
  expect(manual).toMatchObject({ staleTime: Infinity, refetchInterval: false })
  expect(manual.refetchOnMount(old)).toBe(true)
  const usual = refreshOptions({ every: 5, onReturn: true })
  expect(usual).toMatchObject({ staleTime: 300_000, refetchInterval: 300_000 })
  expect(usual.refetchOnMount(old)).toBe('always')
  expect(usual.refetchOnMount(recent)).toBe(true)
})

it('says how fresh the list is', () => {
  const ago = (minutes: number) => updatedLabel(0, minutes * 60_000)
  expect([0.5, 4.9, 60, 1500].map(ago)).toEqual([
    'Updated just now',
    'Updated 4 min ago',
    'Updated 1 hr ago',
    'Updated over a day ago',
  ])
})

it('offers known labels first and a new one only when it is new', () => {
  const names = (typed: string) =>
    labelChoices(typed, ['checkout', 'Checks', 'sale'], ['sale']).map(
      ({ label, isNew }) => (isNew ? '+' : '') + label,
    )
  expect(names('')).toEqual(['checkout', 'Checks'])
  expect(names('check')).toEqual(['checkout', 'Checks', '+check'])
  expect(names('checkout')).toEqual(['checkout'])
  expect(names('sale')).toEqual([])
  expect(names('gift-')).toEqual(['+gift'])
  expect(labelText('  gift  card')).toBe('gift-card')
})

it('says in Settings whether the saved key works', () => {
  const account = { site: 'example-team.atlassian.net' }
  expect(jiraHealth(null, null, false).label).toBe('Not connected')
  expect(jiraHealth(account, null, true).label).toBe('Checking…')
  expect(jiraHealth(account, null, false)).toEqual({ tone: 'ready', label: 'Connected' })
  expect(jiraHealth(account, { kind: 'signIn', message: '' }, false).label).toBe('Needs a new key')
  expect(jiraHealth(account, { kind: 'network', message: '' }, false).label).toBe('Can’t connect')
})

it('sends each Jira action to its native command', async () => {
  const invoke = vi.fn(async () => null)
  const jira = createJiraServices(invoke as never)
  await jira.transition('SHOP-1', '3')
  await jira.comment('SHOP-1', 'hello', true)
  await jira.tickets({ view: 'mine' })
  await jira.branches('10001')
  expect(invoke.mock.calls).toEqual([
    ['jira_transition', { key: 'SHOP-1', id: '3', resolution: null }],
    ['jira_comment', { key: 'SHOP-1', text: 'hello', internal: true }],
    ['jira_tickets', { query: { view: 'mine' } }],
    ['jira_branches', { id: '10001' }],
  ])
})

describe('Jira boards and teams', () => {
  const columns = [
    { name: 'Next', statuses: ['1', '2'] },
    { name: 'Doing', statuses: ['3'] },
  ]
  const at = (key: string, id: string, stage: 'todo' | 'active' | 'done' = 'todo') =>
    ticket(key, { status: { id, name: `Status ${id}`, stage } })

  it('keeps the board’s columns, order and empty ones', () => {
    const tickets = [at('A-2', '2'), at('A-1', '1')]
    expect(outline(groupBoard({ columns, sprints: [] }, tickets))).toEqual([
      ['Next', ['A-2', 'A-1']],
      ['Doing', []],
    ])
    expect(outline(groupBoard({ columns, sprints: [] }, [at('A-3', '9')])).at(-1)).toEqual([
      'Not on the board',
      ['A-3'],
    ])
  })

  it('falls back to progress when the board’s setup is private', () => {
    const tickets = [at('A-1', '1', 'active'), at('A-2', '2', 'done')]
    expect(outline(groupBoard({ columns: [], sprints: [] }, tickets))).toEqual([
      ['To do', []],
      ['In progress', ['A-1']],
      ['Done', ['A-2']],
    ])
  })

  it('says how a sprint is going', () => {
    const sprint = (end: Date | null) => ({
      columns,
      sprints: [{ id: '1', name: 'Sprint 7', end: end?.toISOString() ?? null }],
    })
    const tickets = [at('A-1', '1'), at('A-2', '5', 'done')]
    const says = (end: Date | null) => sprintSummary(sprint(end), tickets, now)
    expect(says(new Date(2027, 0, 5, 1))).toBe('Sprint 7 · 7 days left · 1 of 2 done')
    expect(says(new Date(2026, 11, 29, 9))).toBe('Sprint 7 · ends today · 1 of 2 done')
    expect(says(new Date(2026, 11, 26))).toBe('Sprint 7 · ended 3 days ago · 1 of 2 done')
    expect(says(null)).toBe('Sprint 7 · 1 of 2 done')
    const long = {
      columns,
      sprints: [{ id: '1', name: 'Make checkout reliable '.repeat(4), end: null }],
    }
    expect(sprintSummary(long, tickets, now)).toMatch(/^.{35}… · 1 of 2 done$/)
    expect(sprintSummary({ columns, sprints: [] }, tickets, now)).toBe('')
  })

  it('filters by the people on screen, me first', () => {
    const tickets = [
      ticket('A-1', { assignee: { id: 'z', name: 'Zoe', me: false } }),
      ticket('A-2', { assignee: { id: 'me', name: 'Sam', me: true } }),
      ticket('A-3'),
    ]
    expect(peopleChoices(tickets).map(({ label }) => label)).toEqual([
      'Everyone',
      'Me',
      'Zoe',
      'Unassigned',
    ])
    const keys = (person: string) => ofPerson(tickets, person).map(({ key }) => key)
    expect(keys('everyone')).toHaveLength(3)
    expect(keys('z')).toEqual(['A-1'])
    expect(keys('nobody')).toEqual(['A-3'])
  })

  it('finds the projects the person works in most', () => {
    const keys = ['B-1', 'A_X-1', 'B-2', 'C-1'].map((key) => ({ key }))
    expect(projectsOf(keys, 2)).toEqual(['B', 'A_X'])
  })

  it('remembers stars and survives damaged settings', () => {
    const place = { kind: 'board', id: '1', name: 'Shop' } as const
    const starred = toggleStar({ open: null, starred: [] }, place)
    expect(savedPlaces(JSON.stringify(starred)).starred).toEqual([place])
    expect(toggleStar(starred, place).starred).toEqual([])
    for (const saved of [null, '{', '{}', '{"open":5,"starred":[{"kind":"x"},null]}'])
      expect(savedPlaces(saved)).toEqual({ open: null, starred: [] })
  })
})

describe('Jira releases', () => {
  const spring = (date: string | null, released = false) => ({
    releases: [{ name: 'Spring', date, released }],
  })
  const tickets = [
    ticket('SHOP-1', { ...spring('2027-01-10'), status: done }),
    ticket('SHOP-2', { ...spring('2027-01-10'), due: '2026-12-20' }),
    ticket('SHOP-3', { ...spring('2027-01-10'), status: active }),
    ticket('APP-1', { ...spring('2026-12-01', true), project: 'App', status: done }),
    ticket('PAY-1', { ...spring('2027-01-10'), project: 'Billing' }),
  ]

  it('shows a release by project, with work left first and finished work folded', () => {
    const groups = groupRelease(tickets, 'Spring', [], '', now)
    expect(outline(groups)).toEqual([
      ['Billing', ['PAY-1']],
      ['Shop', ['SHOP-3', 'SHOP-2']],
      ['App', []],
    ])
    expect(groups.map(({ done, total, folded }) => [done, total, folded])).toEqual([
      [0, 1, 0],
      [1, 3, 1],
      [1, 1, 1],
    ])
    expect(groups.map(({ note }) => note)).toEqual(['', '', expect.stringMatching(/^Released /)])
    expect(releaseSummary(tickets, 'Spring', true, now)).toMatch(/^Due .+ · 2 of 5 done · 1 late$/)
    expect(releaseSummary(tickets, 'Spring', false, now)).toContain('2 of the latest 5 done')
  })

  it('unfolds one project, and keeps the open ticket in view once it is done', () => {
    const shown = (unfolded: string[], keep: string) =>
      groupRelease(tickets, 'Spring', unfolded, keep, now).flatMap((group) =>
        group.tickets.map(({ key }) => key),
      )
    expect(shown(['APP'], '')).toEqual(['PAY-1', 'SHOP-3', 'SHOP-2', 'APP-1'])
    expect(shown([], 'SHOP-1')).toEqual(['PAY-1', 'SHOP-3', 'SHOP-2', 'SHOP-1'])
  })

  it('says when a release goes out', () => {
    const day = (date: string | null, released = false) => releaseDay({ date, released }, now)
    expect(day('2026-12-29')).toBe('Due today')
    expect(day('2026-12-30')).toBe('Due tomorrow')
    expect(day('2026-12-01')).toMatch(/^Was due /)
    expect(day(null)).toBe('')
    expect(day(null, true)).toBe('Released')
  })

  it('lists what is coming up by date, and only recent releases after it', () => {
    const named = (name: string, date: string | null, released = false, mine = false) => ({
      name,
      date,
      released,
      mine,
      projects: ['Shop'],
    })
    const sections = releaseSections(
      [
        named('Later', null),
        named('March', '2027-03-01'),
        named('January', '2027-01-10'),
        named('Mine', '2027-02-01', false, true),
        named('Ancient', '2024-01-01', true),
        named('November', '2026-11-20', true),
        named('December', '2026-12-10', true),
      ],
      now,
    )
    const names = (list: { name: string }[]) => list.map(({ name }) => name)
    expect(names(sections.mine)).toEqual(['Mine'])
    expect(names(sections.others)).toEqual(['January', 'March', 'Later'])
    expect(names(sections.out)).toEqual(['December', 'November'])
  })

  it('keeps a starred release in the sidebar', () => {
    const place = { kind: 'release', id: 'Spring', name: 'Spring' }
    expect(savedPlaces(JSON.stringify({ open: place, starred: [place] }))).toEqual({
      open: place,
      starred: [place],
    })
  })
})
