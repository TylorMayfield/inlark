import { describe, expect, it, vi } from 'vitest'
import type {
  ZephyrCycle,
  ZephyrOutcome,
  ZephyrStep,
  ZephyrTest,
} from '../apps/desktop/src/renderer/src/zephyr/contracts'
import {
  chosenProjects,
  digest,
  filterTests,
  groupCycle,
  groupCycles,
  groupMine,
  openSteps,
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
