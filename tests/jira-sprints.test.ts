import { describe, expect, it } from 'vitest'
import type { JiraBoardSprint, JiraTicket } from '../apps/desktop/src/renderer/src/jira/contracts'
import {
  sprintDates,
  sprintFacts,
  sprintSteps,
} from '../apps/desktop/src/renderer/src/jira/sprints'

const today = new Date(2026, 11, 29, 15).getTime()
const on = (month: number, day: number, year = 2026) =>
  new Date(year, month - 1, day, 9).toISOString()
const sprint = (
  id: string,
  state: JiraBoardSprint['state'],
  start: string | null = null,
  end: string | null = null,
): JiraBoardSprint => ({ id, name: `Sprint ${id}`, state, start, end })
const running = (...ids: string[]) => ({
  columns: [],
  sprints: ids.map((id) => ({ id, name: `Sprint ${id}`, end: on(1, 7, 2027) })),
})
const tickets = (['done', 'todo'] as const).map(
  (stage) => ({ status: { name: stage, stage } }) as JiraTicket,
)

describe('Jira sprints', () => {
  const all = [
    sprint('10', 'closed', on(11, 20), on(12, 3)),
    sprint('11', 'closed', on(12, 4), on(12, 17)),
    sprint('12', 'active', on(12, 18), on(1, 7, 2027)),
    sprint('13', 'future', on(1, 8, 2027), on(1, 21, 2027)),
    sprint('14', 'future'),
  ]

  it('steps from the oldest sprint to the furthest planned one', () => {
    const steps = sprintSteps(running('12'), all)
    expect(steps.map((step) => [step.id, step.when, step.sprints])).toEqual([
      ['10', 'earlier', ['10']],
      ['11', 'earlier', ['11']],
      ['now', 'now', ['12']],
      ['13', 'upcoming', ['13']],
      ['14', 'upcoming', ['14']],
    ])
    expect(sprintDates(steps[1]!, today)).toBe('Dec 4 to Dec 17')
    expect(sprintDates(steps[2]!, today)).toBe('Dec 18 to Jan 7')
    expect(sprintDates(steps[4]!, today)).toBe('')
    const old = { ...steps[0]!, start: on(1, 6), end: on(1, 19) }
    expect(sprintDates(old, today)).toBe('Jan 6, 2026 to Jan 19, 2026')
  })

  it('keeps parallel sprints together and works without a running one', () => {
    expect(sprintSteps(running('12', '15'))[0]).toMatchObject({
      name: 'Sprint 12, Sprint 15',
      sprints: ['12', '15'],
      end: null,
    })
    const between = sprintSteps(running(), all)
    expect(between.find((step) => step.id === 'now')).toMatchObject({
      name: 'No sprint running',
      sprints: [],
    })
    expect(sprintSteps(running(), [])).toEqual([])
  })

  it('says when each sprint is and how it is going', () => {
    const steps = sprintSteps(running('12'), all)
    const says = steps.map((step) => sprintFacts(step, tickets, today))
    expect(says).toEqual([
      'ended Dec 3 · 1 of 2 done',
      'ended Dec 17 · 1 of 2 done',
      '9 days left · 1 of 2 done',
      'starts Jan 8 · 2 tickets',
      'not planned yet · 2 tickets',
    ])
    expect(sprintFacts(steps[2]!, undefined, today)).toBe('9 days left')
    const ending = (end: string) => sprintFacts({ ...steps[2]!, end }, [], today)
    expect([on(12, 29), on(12, 30), on(12, 28), on(12, 20)].map(ending)).toEqual([
      'ends today',
      'ends tomorrow',
      'ended yesterday',
      'ended 9 days ago',
    ])
  })
})
