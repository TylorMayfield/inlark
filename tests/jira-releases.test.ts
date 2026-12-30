import { describe, expect, it } from 'vitest'
import type { JiraReleaseName, JiraTicket } from '../apps/desktop/src/renderer/src/jira/contracts'
import { groupRelease } from '../apps/desktop/src/renderer/src/jira/model'
import {
  changeBundle,
  commonName,
  keepApart,
  listNames,
  movePlaces,
  releaseEntries,
  releasePlace,
  savedBundles,
  suggestBundles,
  type JiraBundles,
} from '../apps/desktop/src/renderer/src/jira/releases'

const none: JiraBundles = { together: [], apart: [] }
const release = (
  name: string,
  project: string,
  date: string | null = null,
  change: Partial<JiraReleaseName> = {},
): JiraReleaseName => ({ name, projects: [project], date, released: false, mine: false, ...change })
const pair = changeBundle(none, [], { name: 'Release 2.1', releases: ['App 2.1', 'Web 2.1'] })
const place = (id: string, name = id) => ({ kind: 'release' as const, id, name })
const suggested = (releases: JiraReleaseName[], bundles = none) =>
  suggestBundles(releaseEntries(releases, bundles), bundles).map(({ reason, entries }) => [
    reason,
    entries.map(({ name }) => name),
  ])

describe('Jira releases combined by hand', () => {
  it('shows combined releases as one, dated by what is still to come', () => {
    const entries = releaseEntries(
      [
        release('App 2.1', 'App', '2026-12-01', { released: true }),
        release('Web 2.1', 'Web', '2027-01-14', { mine: true }),
        release('Other', 'Web'),
      ],
      pair,
    )
    expect(entries).toMatchObject([
      {
        id: 'App 2.1',
        name: 'Release 2.1',
        projects: ['App', 'Web'],
        date: '2027-01-14',
        released: false,
        mine: true,
      },
      { id: 'Other', parts: ['Other'] },
    ])
    expect(releasePlace(pair, 'Web 2.1')).toEqual(place('App 2.1', 'Release 2.1'))
  })

  it('suggests what looks like one release, and says why', () => {
    expect(suggested([release('Spring-Launch', 'App'), release('spring launch', 'Web')])).toEqual([
      ['name', ['Spring-Launch', 'spring launch']],
    ])
    expect(
      suggested([
        release('App 2.1', 'App', '2027-01-10'),
        release('Web v2.1', 'Web', '2027-01-14'),
        release('Billing', 'Billing', '2027-01-20'),
        release('Checkout', 'Shop', '2027-01-20'),
      ]),
    ).toEqual([
      ['version', ['App 2.1', 'Web v2.1']],
      ['day', ['Billing', 'Checkout']],
    ])
  })

  it('does not suggest releases of one project, far apart, or already out', () => {
    expect(
      suggested([
        release('2.1', 'App', '2027-01-10'),
        release('2.1 hotfix', 'App', '2027-01-10'),
        release('Web 2.1', 'Web', '2027-09-10'),
        release('Old 2.1', 'Old', '2027-01-10', { released: true }),
      ]),
    ).toEqual([])
  })

  it('stops suggesting what the person keeps separate', () => {
    const releases = [release('App 2.1', 'App'), release('Web 2.1', 'Web')]
    expect(suggested(releases, keepApart(none, ['App 2.1'], ['Web 2.1']))).toEqual([])
    // Separating them again counts too, and so does leaving one of several out.
    expect(
      suggested(releases, changeBundle(pair, ['App 2.1', 'Web 2.1'], { name: '', releases: [] })),
    ).toEqual([])
    const partly = changeBundle(
      none,
      [],
      { name: 'Release 2.1', releases: ['App 2.1', 'Web 2.1'] },
      ['App 2.1', 'Web 2.1', 'Api 2.1'],
    )
    expect(suggested([...releases, release('Api 2.1', 'Api')], partly)).toEqual([])
  })

  it('suggests a newcomer for releases that are already combined', () => {
    expect(
      suggested(
        [release('App 2.1', 'App'), release('Web 2.1', 'Web'), release('Api 2.1', 'Api')],
        pair,
      ),
    ).toEqual([['version', ['Release 2.1', 'Api 2.1']]])
  })

  it('keeps stars pointing at the right release', () => {
    const both = ['App 2.1', 'Web 2.1']
    const starred = { open: place('Web 2.1'), starred: [place('App 2.1'), place('Web 2.1')] }
    const joined = movePlaces(starred, pair, [], both)
    expect(joined).toEqual({
      open: place('App 2.1', 'Release 2.1'),
      starred: [place('App 2.1', 'Release 2.1')],
    })
    // Taking out the release that identified it moves the star along.
    const next = ['Web 2.1', 'Api 2.1']
    const changed = changeBundle(pair, both, { name: 'Release 2.1', releases: next })
    expect(movePlaces(joined, changed, both, next).starred).toEqual([
      place('Web 2.1', 'Release 2.1'),
    ])
    const apart = changeBundle(pair, both, { name: '', releases: [] })
    expect(movePlaces(joined, apart, both, []).starred).toEqual([place('App 2.1')])
  })

  it('proposes a name from what the releases share', () => {
    expect(commonName(['App 2.1', 'Web v2.1'])).toBe('Release 2.1')
    expect(commonName(['Spring launch app', 'Spring Launch web'])).toBe('Spring launch')
    expect(commonName(['Billing', 'Checkout'])).toBe('')
    expect(commonName(['App 2.1'])).toBe('App 2.1')
    expect(commonName([])).toBe('')
    expect(listNames(['A', 'B', 'C', 'D'])).toBe('A, B and 2 more')
  })

  it('says what each project calls a combined release', () => {
    const ticket = (key: string, name: string) =>
      ({
        key,
        project: key.split('-')[0],
        due: null,
        status: { name: 'To Do', stage: 'todo' },
        releases: [{ name, date: '2027-01-14', released: false }],
      }) as JiraTicket
    const tickets = [ticket('APP-1', 'App 2.1'), ticket('WEB-1', 'Web 2.1')]
    const groups = groupRelease(tickets, ['App 2.1', 'Web 2.1'], [], '', Date.now())
    expect(groups.map(({ label, note }) => [label, note])).toEqual([
      ['APP', 'App 2.1'],
      ['WEB', 'Web 2.1'],
    ])
  })

  it('survives saved data it can’t read', () => {
    expect(savedBundles(null)).toEqual(none)
    expect(
      savedBundles('{"together":[{"name":"x","releases":["a"]},null],"apart":[["a"]]}'),
    ).toEqual(none)
    expect(savedBundles(JSON.stringify(pair))).toEqual(pair)
  })
})
