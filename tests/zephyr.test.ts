import { describe, expect, it, vi } from 'vitest'
import type {
  ZephyrCase,
  ZephyrCaseDetail,
  ZephyrCycle,
  ZephyrFolder,
  ZephyrOutcome,
  ZephyrStep,
  ZephyrTest,
} from '../apps/desktop/src/renderer/src/zephyr/contracts'
import {
  caseChange,
  caseValue,
  emptyCase,
  fillCycle,
  isChanged,
  movesSteps,
  moveStep,
  newStep,
  rebase,
} from '../apps/desktop/src/renderer/src/zephyr/forms'
import {
  filterCases,
  libraryRows,
  options,
  places,
  recordLast,
  within,
} from '../apps/desktop/src/renderer/src/zephyr/library'
import {
  chosenProjects,
  digest,
  filterTests,
  groupCycle,
  groupCycles,
  groupMine,
  groupRecent,
  openSteps,
  splitPictures,
  pictureAddress,
  progress,
  replaceTest,
  suggestion,
} from '../apps/desktop/src/renderer/src/zephyr/model'
import { createZephyrServices } from '../apps/desktop/src/renderer/src/zephyr/services'

const outcomes: ZephyrOutcome[] = ['todo', 'active', 'pass', 'fail', 'blocked', 'other']
const status = (outcome: ZephyrOutcome) => ({
  id: outcomes.indexOf(outcome) + 1,
  name: outcome,
  outcome,
})
const test = (
  key: string,
  outcome: ZephyrOutcome,
  change: Partial<ZephyrTest> = {},
): ZephyrTest => ({
  id: key,
  case: key,
  name: `Name of ${key}`,
  project: 'SHOP',
  status: status(outcome),
  cycle: { key: 'SHOP-R1', name: 'Release 1' },
  assignee: null,
  ranBy: null,
  ended: null,
  url: '',
  ...change,
})
const cycle = (key: string, outcome: ZephyrOutcome, owned = false): ZephyrCycle => ({
  key,
  name: key,
  project: 'SHOP',
  status: status(outcome),
  owned,
  start: null,
  end: null,
  url: '',
})
const step = (id: string, outcome: ZephyrOutcome | null): ZephyrStep => ({
  id,
  action: '',
  data: '',
  expected: '',
  actual: '',
  actualLocked: false,
  status: outcome && status(outcome),
})
const outline = (groups: ReturnType<typeof groupMine>) =>
  groups.map(({ label, tests }) => [label, tests.map((item) => item.case)])

describe('Zephyr lists', () => {
  it('reads my tests as a plan, by cycle and then by number', () => {
    const later = { cycle: { key: 'SHOP-R10', name: 'Release 10' } }
    expect(
      outline(
        groupMine([
          test('S-T10', 'todo'),
          test('S-T1', 'todo', later),
          test('S-T2', 'todo'),
          test('S-T3', 'pass', { ended: '2026-12-01T00:00:00Z' }),
          test('S-T4', 'pass', { ended: '2026-12-09T00:00:00Z' }),
          test('S-T5', 'fail'),
          test('S-T6', 'active'),
        ]),
      ),
    ).toEqual([
      ['In progress', ['S-T6']],
      ['To run', ['S-T2', 'S-T10', 'S-T1']],
      ['Failed or blocked', ['S-T5']],
      ['Recently passed', ['S-T4', 'S-T3']],
    ])
  })

  it('puts what went wrong first in a cycle, and never loses a test', () => {
    const tests = outcomes.map((outcome, index) => test(`S-T${index}`, outcome))
    const groups = groupCycle(tests)
    expect(groups[0]!.label).toBe('Failed or blocked')
    expect(groups.flatMap((group) => group.tests)).toHaveLength(tests.length)
    expect(groupMine(tests).flatMap((group) => group.tests)).toHaveLength(tests.length)
    expect(progress(tests).reduce((sum, part) => sum + part.count, 0)).toBe(tests.length)
  })

  it('shows each cycle once, the newest first', () => {
    const groups = groupCycles([
      cycle('S-R2', 'active'),
      cycle('S-R10', 'active'),
      cycle('S-R3', 'todo', true),
      cycle('S-R4', 'pass', true),
      cycle('S-R5', 'todo'),
    ])
    expect(groups.map(({ label, cycles }) => [label, cycles.map(({ key }) => key)])).toEqual([
      ['Yours', ['S-R3']],
      ['In progress', ['S-R10', 'S-R2']],
      ['Not finished', ['S-R5']],
      ['Finished', ['S-R4']],
    ])
  })

  it('sums up and filters', () => {
    const tests = [test('S-T1', 'todo'), test('S-T2', 'fail'), test('S-T3', 'pass')]
    expect(digest(tests)).toBe('1 to run · 1 failed')
    expect(digest([test('S-T3', 'pass')])).toBe('All done')
    expect(digest([])).toBe('')
    expect(filterTests(tests, ' release t2 ').map((item) => item.case)).toEqual(['S-T2'])
    expect(filterTests(tests, '  ')).toHaveLength(3)
  })

  it('updates only the changed test', () => {
    const tests = [test('S-T1', 'todo'), test('S-T2', 'todo')]
    const next = replaceTest(tests, test('S-T2', 'pass', { cycle: null }))
    expect(next.map((item) => item.status.outcome)).toEqual(['todo', 'pass'])
    expect(next[0]).toBe(tests[0])
    expect(next[1]!.cycle?.name).toBe('Release 1')
  })
})

describe('Zephyr steps', () => {
  const choices = outcomes.map(status)
  const suggest = (now: ZephyrOutcome, ...steps: (ZephyrOutcome | null)[]) =>
    suggestion({
      status: status(now),
      choices,
      steps: steps.map((outcome, index) => step(String(index), outcome)),
    })?.status.outcome

  it('suggests a result once the steps agree', () => {
    expect(suggest('todo', 'pass', 'pass')).toBe('pass')
    expect(suggest('todo', 'pass', 'fail', null)).toBe('fail')
    expect(suggest('active', 'pass', 'blocked')).toBe('blocked')
    expect(suggest('todo', 'pass', null)).toBeUndefined()
    expect(suggest('todo', 'pass', 'other')).toBeUndefined()
    expect(suggest('pass', 'pass')).toBeUndefined()
    expect(suggest('todo')).toBeUndefined()
  })

  it('leaves recorded steps alone when passing the rest', () => {
    const steps = [step('a', 'fail'), step('b', null), step('c', 'todo'), step('d', 'pass')]
    expect(openSteps(steps)).toEqual([
      { index: 1, step: 'b' },
      { index: 2, step: 'c' },
    ])
  })
})

describe('Zephyr projects', () => {
  const project = (key: string, mine = false) => ({ key, name: null, mine })
  const many = ['A', 'B', 'C', 'D'].map((key) => project(key))

  it('starts with the projects the person has tickets in', () => {
    expect(chosenProjects([project('A'), project('B', true)], null)).toEqual(['B'])
    expect(chosenProjects(many.slice(0, 2), null)).toEqual(['A', 'B'])
    expect(chosenProjects(many, null)).toEqual([])
  })

  it('keeps a choice, without projects that are gone', () => {
    expect(chosenProjects(many, '["C","GONE"]')).toEqual(['C'])
    for (const broken of ['["GONE"]', '{', '7'])
      expect(chosenProjects([project('A', true)], broken)).toEqual(['A'])
  })
})

describe('All Zephyr tests', () => {
  const folder = (id: number, parent: number | null, name: string, index = 0): ZephyrFolder => ({
    id,
    parent,
    name,
    index,
    project: 'SHOP',
  })
  const item = (key: string, change: Partial<ZephyrCase> = {}): ZephyrCase => ({
    key,
    name: `Name of ${key}`,
    project: 'SHOP',
    folder: null,
    state: 'Approved',
    priority: null,
    labels: [],
    owner: null,
    last: null,
    lastAt: null,
    ...change,
  })
  const folders = [
    folder(2, 1, 'Cards'),
    folder(3, null, 'Account', 1),
    folder(1, null, 'Checkout'),
  ]
  const cases = [
    item('SHOP-T10', { folder: 2, labels: ['smoke', 'slow'], last: status('fail') }),
    item('SHOP-T2', { folder: 2, labels: ['smoke'], last: status('pass') }),
    item('SHOP-T3', { folder: 1 }),
    item('SHOP-T4', { state: 'Draft' }),
  ]

  it('lists folders below the one they are in, and counts what is inside', () => {
    const all = places(folders, cases)
    expect(all.map(({ path, depth, count }) => [path, depth, count])).toEqual([
      ['Checkout', 0, 3],
      ['Checkout / Cards', 1, 2],
      ['Account', 0, 0],
      ['No folder', 0, 1],
    ])
    expect([...within(all, 'folder:1')!]).toEqual(['folder:1', 'folder:2'])
    expect([...within(all, 'none:SHOP')!]).toEqual(['none:SHOP'])
    expect(within(all, 'folder:gone')).toBeNull()
  })

  it('never loses a test case, whatever the folders look like', () => {
    const odd = [folder(1, 2, 'A'), folder(2, 1, 'B'), folder(3, 99, 'C')]
    const inside = [1, 2, 3, null].map((id, index) => item(`SHOP-T${index}`, { folder: id }))
    const other = item('APP-T1', { project: 'APP' })
    const all = places(odd, [...inside, other])
    const rows = libraryRows(all, [...inside, other])
    expect(rows.filter((row) => 'item' in row)).toHaveLength(5)
    expect(all.filter(({ depth }) => !depth).map(({ key, count }) => [key, count])).toEqual([
      ['project:APP', 1],
      ['project:SHOP', 4],
    ])
  })

  it('shows test cases under their folder in the order of their numbers', () => {
    const rows = libraryRows(places(folders, cases), cases)
    expect(rows.map((row) => ('item' in row ? row.item.key : row.place.path))).toEqual([
      'Checkout',
      'SHOP-T3',
      'Checkout / Cards',
      'SHOP-T2',
      'SHOP-T10',
      'No folder',
      'SHOP-T4',
    ])
  })

  it('combines words, filters and a folder', () => {
    const find = (...rest: [string, Parameters<typeof filterCases>[2], (string | null)?]) =>
      filterCases(
        cases,
        rest[0],
        rest[1],
        rest[2] ? within(places(folders, cases), rest[2]) : null,
      ).map(({ key }) => key)
    expect(find('smoke t10', {})).toEqual(['SHOP-T10'])
    expect(find('', { last: ['fail', 'pass'], label: ['slow'] })).toEqual(['SHOP-T10'])
    expect(find('', { last: ['todo'] }, 'folder:1')).toEqual(['SHOP-T3'])
    expect(find('', { label: [''] })).toEqual(['SHOP-T3', 'SHOP-T4'])
  })

  it('offers what there is to choose, and keeps a choice that matches nothing', () => {
    expect(options(cases, 'last').map(({ value, count }) => [value, count])).toEqual([
      ['fail', 1],
      ['pass', 1],
      ['todo', 2],
    ])
    expect(options(cases, 'label', ['old']).map(({ label, count }) => [label, count])).toEqual([
      ['old', 0],
      ['slow', 1],
      ['smoke', 2],
      ['No label', 2],
    ])
  })

  it('shows a new result, unless a later one is known', () => {
    const ran = test('SHOP-T2', 'fail', { ended: '2026-12-05T00:00:00Z' })
    expect(recordLast(item('SHOP-T2'), ran).last?.outcome).toBe('fail')
    const later = item('SHOP-T2', { last: status('pass'), lastAt: '2026-12-09T00:00:00Z' })
    expect(recordLast(later, ran)).toBe(later)
    expect(recordLast(item('SHOP-T3'), ran).last).toBeNull()
  })
})

it('asks the native side by name', async () => {
  const invoke = vi.fn().mockResolvedValue(null)
  const services = createZephyrServices(invoke)
  await services.steps('21', [{ index: 1, step: '102', status: 2 }])
  await services.result('21', 3)
  expect(invoke.mock.calls).toEqual([
    ['zephyr_steps', { id: '21', changes: [{ index: 1, step: '102', status: 2 }] }],
    ['zephyr_result', { id: '21', status: 3 }],
  ])
})

describe('Writing Zephyr test cases', () => {
  const detail = (change: Partial<ZephyrCaseDetail> = {}): ZephyrCaseDetail => ({
    key: 'SHOP-T1',
    name: 'Pay by card',
    project: 'SHOP',
    folder: 8,
    state: 'Draft',
    priority: 'High',
    labels: ['smoke', 'web'],
    owner: null,
    last: null,
    lastAt: null,
    objective: 'Cards work',
    precondition: '',
    script: null,
    steps: ['Open', 'Pay'].map((action) => ({
      action,
      data: '',
      expected: '',
      calls: null,
      pictures: {},
      locked: [],
    })),
    tickets: [],
    hiddenTickets: 0,
    runs: [],
    moreRuns: false,
    url: '',
    pictures: {},
    revision: 'a',
    stateId: 40,
    priorityId: 50,
    locked: [],
    ...change,
  })
  const base = caseValue(detail())
  const draft = (change: Partial<typeof base>) => ({
    revision: 'a',
    base,
    value: { ...base, ...change },
  })

  it('sends only what was changed', () => {
    expect(isChanged(base, { ...base, name: 'Pay by card ', labels: 'smoke,web' })).toBe(false)
    expect(isChanged(base, { ...base, steps: [...base.steps, newStep()] })).toBe(false)
    expect(caseChange(base, { ...base, folder: '0', objective: '', labels: 'smoke' })).toEqual({
      folder: 0,
      objective: '',
      labels: ['smoke'],
    })
    const steps = moveStep(base.steps, 0, 1)
    expect(caseChange(base, { ...base, steps }).steps?.map((step) => step.from)).toEqual([1, 0])
    expect(caseChange(emptyCase('SHOP'), { ...emptyCase('SHOP', '8'), name: 'New' })).toEqual({
      name: 'New',
      folder: 8,
    })
  })

  it('warns about steps that move, not about new ones at the end', () => {
    const added = { ...newStep(), action: 'Leave' }
    expect(movesSteps(base, { ...base, steps: [...base.steps, added] })).toBe(false)
    expect(movesSteps(base, { ...base, steps: [added, ...base.steps] })).toBe(true)
    expect(movesSteps(base, { ...base, steps: base.steps.slice(1) })).toBe(true)
  })

  it('carries typed text over to a newer version, and keeps the other changes', () => {
    const newer = detail({ revision: 'b', name: 'Pay by any card', objective: 'All cards work' })
    const next = rebase(draft({ precondition: 'Signed in' }), newer)!
    expect(caseChange(next.base, next.value)).toEqual({ precondition: 'Signed in' })
    expect(next.value.name).toBe('Pay by any card')
    const typed = [...base.steps, { ...newStep(), action: 'Leave' }]
    expect(rebase(draft({ steps: typed }), newer)!.value.steps).toHaveLength(3)
  })

  it('never guesses when both changed the steps', () => {
    const newer = detail({ revision: 'b', steps: detail().steps.slice(1) })
    const typed = [...base.steps, { ...newStep(), action: 'Leave' }]
    expect(rebase(draft({ steps: typed }), newer)).toBeNull()
    expect(rebase(draft({ name: 'Other' }), newer)!.value.steps).toHaveLength(1)
  })

  it('keeps the steps of a new test case that was made without them', () => {
    const value = { ...emptyCase('SHOP'), name: 'New', steps: [{ ...newStep(), action: 'Pay' }] }
    const blank = { action: '', data: '', expected: '', calls: null, pictures: {}, locked: [] }
    const made = detail({ name: 'New', objective: '', labels: [], steps: [blank] })
    const next = rebase({ revision: '', base: { ...value, steps: [] }, value }, made)!
    expect(caseChange(next.base, next.value)).toEqual({
      steps: [{ from: null, action: 'Pay', data: '', expected: '' }],
    })
  })
})

describe('Filling a Zephyr test cycle', () => {
  const about = (cause: unknown) => cause as { kind: string; message: string }
  const fill = (tests: string[], add: (test: string) => Promise<void>, stopped = () => false) =>
    fillCycle(tests, add, about, () => undefined, stopped)

  it('goes on after a test that is refused, and says which', async () => {
    const add = vi.fn((test: string) =>
      test === 'T2'
        ? Promise.reject({ kind: 'other', message: 'Has test data' })
        : Promise.resolve(),
    )
    expect(await fill(['T1', 'T2', 'T3'], add)).toEqual({
      added: ['T1', 'T3'],
      left: ['T2'],
      unsure: [],
      reason: 'Has test data',
    })
  })

  it('stops when it is unclear whether a test was added', async () => {
    const add = vi.fn(() => Promise.reject({ kind: 'unconfirmed', message: 'Unclear' }))
    const result = await fill(['T1', 'T2'], add)
    expect(add).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ added: [], left: ['T2'], unsure: ['T1'] })
  })

  it('can be stopped', async () => {
    const add = vi.fn(() => Promise.resolve())
    const result = await fill(['T1', 'T2'], add, () => add.mock.calls.length > 0)
    expect(result).toMatchObject({ added: ['T1'], left: ['T2'] })
  })
})

it('lists recent Zephyr runs a day at a time', () => {
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString()
  const groups = groupRecent(
    [
      test('S-T1', 'pass', { ended: at(29, 9) }),
      test('S-T2', 'fail', { ended: at(30, 8) }),
      test('S-T3', 'pass', { ended: at(30, 9) }),
      test('S-T4', 'pass', { ended: at(20, 9) }),
    ],
    new Date(2026, 11, 30, 12),
  )
  expect(groups.map(({ tests }) => tests.map((item) => item.case))).toEqual([
    ['S-T3', 'S-T2'],
    ['S-T1'],
    ['S-T4'],
  ])
  expect(groups.map(({ label }) => label).slice(0, 2)).toEqual(['Today', 'Yesterday'])
})

it('puts Zephyr pictures where they were in the text', () => {
  const picture = (at: number) => ({ at, src: 'x', name: `${at}.png`, width: null, height: null })
  const [first, last] = [picture(1), picture(2)]
  expect(splitPictures('Type [picture], see [picture]\n[picture]', [first, last])).toEqual([
    'Type [picture], see ',
    first,
    '\n',
    last,
  ])
  expect(splitPictures('Only text', [])).toEqual(['Only text'])
  expect(pictureAddress('https://x.test/a.png?Signature=1')).toBe('https://x.test/a.png')
})
