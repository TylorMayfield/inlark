import type {
  ZephyrCycle,
  ZephyrOutcome,
  ZephyrProject,
  ZephyrStatus,
  ZephyrStep,
  ZephyrTest,
  ZephyrTestDetail,
  ZephyrPicture,
} from './contracts'

export type ZephyrGroup = { id: string; label: string; tests: ZephyrTest[] }

const newest = (a: ZephyrTest, b: ZephyrTest) => (b.ended ?? '').localeCompare(a.ended ?? '')
/** Tests of the same cycle stay together, in the order of their keys. */
const byCycle = (a: ZephyrTest, b: ZephyrTest) =>
  (a.cycle?.name ?? '\uffff').localeCompare(b.cycle?.name ?? '\uffff', undefined, {
    numeric: true,
  }) || a.case.localeCompare(b.case, undefined, { numeric: true })

/** The person's tests as a plan: what to run, what went wrong, and what is behind them. */
export function groupMine(tests: ZephyrTest[]): ZephyrGroup[] {
  const pick = (...outcomes: ZephyrOutcome[]) =>
    tests.filter((test) => outcomes.includes(test.status.outcome))
  return [
    { id: 'active', label: 'In progress', tests: pick('active').sort(byCycle) },
    { id: 'todo', label: 'To run', tests: pick('todo').sort(byCycle) },
    { id: 'wrong', label: 'Failed or blocked', tests: pick('fail', 'blocked').sort(newest) },
    { id: 'other', label: 'Other results', tests: pick('other').sort(newest) },
    { id: 'pass', label: 'Recently passed', tests: pick('pass').sort(newest) },
  ].filter((group) => group.tests.length)
}

/** A cycle's tests, with the ones that need someone first. */
export function groupCycle(tests: ZephyrTest[]): ZephyrGroup[] {
  const pick = (...outcomes: ZephyrOutcome[]) =>
    tests.filter((test) => outcomes.includes(test.status.outcome)).sort(byCycle)
  return [
    { id: 'wrong', label: 'Failed or blocked', tests: pick('fail', 'blocked') },
    { id: 'active', label: 'In progress', tests: pick('active') },
    { id: 'todo', label: 'To run', tests: pick('todo') },
    { id: 'other', label: 'Other results', tests: pick('other') },
    { id: 'pass', label: 'Passed', tests: pick('pass') },
  ].filter((group) => group.tests.length)
}

/** What was run lately, a day at a time. */
export function groupRecent(tests: ZephyrTest[], now = new Date()): ZephyrGroup[] {
  const day = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const yesterday = day(now)
  yesterday.setDate(yesterday.getDate() - 1)
  const groups = new Map<number, ZephyrGroup>()
  for (const test of [...tests].sort(newest)) {
    const date = day(new Date(test.ended ?? 0))
    const time = date.getTime()
    const label =
      time === day(now).getTime()
        ? 'Today'
        : time === yesterday.getTime()
          ? 'Yesterday'
          : date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
    const group = groups.get(time) ?? { id: `day-${time}`, label, tests: [] }
    group.tests.push(test)
    groups.set(time, group)
  }
  return [...groups.values()]
}
/** Runs the person did, whoever they were meant for. */
export const ranByMe = (test: ZephyrTest) => (test.ranBy ?? test.assignee)?.me === true

export type ZephyrCycleGroup = { id: string; label: string; cycles: ZephyrCycle[] }
export function groupCycles(cycles: ZephyrCycle[]): ZephyrCycleGroup[] {
  const finished = (cycle: ZephyrCycle) => cycle.status?.outcome === 'pass'
  const latest = [...cycles].sort((a, b) =>
    b.key.localeCompare(a.key, undefined, { numeric: true }),
  )
  const open = latest.filter((cycle) => !finished(cycle))
  return [
    { id: 'owned', label: 'Yours', cycles: open.filter((cycle) => cycle.owned) },
    {
      id: 'active',
      label: 'In progress',
      cycles: open.filter((cycle) => !cycle.owned && cycle.status?.outcome === 'active'),
    },
    {
      id: 'open',
      label: 'Not finished',
      cycles: open.filter((cycle) => !cycle.owned && cycle.status?.outcome !== 'active'),
    },
    { id: 'done', label: 'Finished', cycles: latest.filter(finished) },
  ].filter((group) => group.cycles.length)
}

export const matches = (text: string, ...fields: (string | undefined)[]) => {
  const all = fields.join(' ').toLowerCase()
  return text
    .toLowerCase()
    .split(/\s+/)
    .every((word) => all.includes(word))
}
export const filterTests = (tests: ZephyrTest[], text: string) =>
  text.trim()
    ? tests.filter((test) =>
        matches(text.trim(), test.name, test.case, test.cycle?.name, test.status.name),
      )
    : tests
export const filterCycles = (cycles: ZephyrCycle[], text: string) =>
  text.trim()
    ? cycles.filter((cycle) => matches(text.trim(), cycle.name, cycle.key, cycle.status?.name))
    : cycles

const count = (tests: ZephyrTest[], ...outcomes: ZephyrOutcome[]) =>
  tests.filter((test) => outcomes.includes(test.status.outcome)).length

export const toRun = (tests: ZephyrTest[]) => count(tests, 'todo', 'active')

/** One line that says how things stand. */
export function digest(tests: ZephyrTest[]) {
  const parts = [
    [toRun(tests), 'to run'],
    [count(tests, 'fail'), 'failed'],
    [count(tests, 'blocked'), 'blocked'],
  ] as const
  const said = parts.filter(([number]) => number).map(([number, word]) => `${number} ${word}`)
  return said.length ? said.join(' · ') : tests.length ? 'All done' : ''
}

/** How far a cycle is, in parts that add up to the whole bar. */
export function progress(tests: ZephyrTest[]) {
  const parts = [
    { outcome: 'pass', label: 'passed', count: count(tests, 'pass') },
    { outcome: 'fail', label: 'failed', count: count(tests, 'fail') },
    { outcome: 'blocked', label: 'blocked', count: count(tests, 'blocked') },
    { outcome: 'other', label: 'with other results', count: count(tests, 'other') },
    { outcome: 'todo', label: 'to run', count: toRun(tests) },
  ] as const
  return parts.filter((part) => part.count)
}

/** The result the steps point to, once they agree and the test doesn't say so yet. */
export function suggestion(
  test: Pick<ZephyrTestDetail, 'steps' | 'status' | 'choices'>,
): { text: string; status: ZephyrStatus } | null {
  const outcomes = test.steps.map((step) => step.status?.outcome)
  const choose = (outcome: ZephyrOutcome, text: string) => {
    const status = test.choices.find((choice) => choice.outcome === outcome)
    return status && test.status.outcome !== outcome ? { text, status } : null
  }
  if (!outcomes.length) return null
  if (outcomes.includes('fail')) return choose('fail', 'A step failed.')
  if (outcomes.includes('blocked')) return choose('blocked', 'A step is blocked.')
  return outcomes.every((outcome) => outcome === 'pass')
    ? choose('pass', 'Every step passed.')
    : null
}

/** Steps without a result yet, which one click can pass. */
export const openSteps = (steps: ZephyrStep[]) =>
  steps.flatMap((step, index) =>
    !step.status || step.status.outcome === 'todo' || step.status.outcome === 'active'
      ? [{ index, step: step.id }]
      : [],
  )

const projectsMax = 10
/** The projects shown: the person's choice, or else those they have tickets in. */
export function chosenProjects(all: ZephyrProject[], saved: string | null): string[] {
  try {
    const keys = JSON.parse(saved ?? 'null') as unknown
    if (Array.isArray(keys)) {
      const known = keys.filter((key) => all.some((project) => project.key === key)) as string[]
      if (known.length) return known.slice(0, projectsMax)
    }
  } catch {
    // The usual choice below.
  }
  const mine = all.filter((project) => project.mine)
  const usual = mine.length ? mine : all.length <= 3 ? all : []
  return usual.slice(0, 5).map((project) => project.key)
}
export const canAddProject = (chosen: string[]) => chosen.length < projectsMax

/** Adds a run that was just logged, once. */
export const addTest = (tests: ZephyrTest[], added: ZephyrTest) => [
  added,
  ...tests.filter((test) => test.id !== added.id),
]

/** Shows a changed test in a list that is already loaded, without asking for the list again. */
export const replaceTest = (tests: ZephyrTest[], changed: ZephyrTest) =>
  tests.map((test) =>
    test.id === changed.id
      ? {
          ...test,
          name: changed.name,
          status: changed.status,
          ranBy: changed.ranBy,
          ended: changed.ended,
        }
      : test,
  )

/** A text in pieces: what is written, and the pictures between it. */
export function splitPictures(text: string, pictures: ZephyrPicture[]) {
  const parts: (string | ZephyrPicture)[] = []
  let written = ''
  // Someone can also have typed these words, so not every one of them is a picture.
  text.split('[picture]').forEach((piece, index) => {
    if (index) {
      const picture = pictures.find(({ at }) => at === index - 1)
      if (picture) {
        parts.push(written, picture)
        written = ''
      } else written += '[picture]'
    }
    written += piece
  })
  return [...parts, written].filter((part) => part !== '')
}

/** What stays the same about a picture's address when Zephyr signs it anew. */
export const pictureAddress = (src: string) => (src.startsWith('data:') ? src : src.split('?')[0]!)
