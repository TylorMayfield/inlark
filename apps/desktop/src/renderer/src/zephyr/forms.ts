import type { ZephyrCaseChange, ZephyrCaseDetail, ZephyrCaseStep } from './contracts'

export type StepValue = Pick<
  ZephyrCaseStep,
  'action' | 'data' | 'expected' | 'calls' | 'locked'
> & {
  /** Only tells the steps of the form apart. */
  id: string
  /** Where the step is in Zephyr, or null for a new one. */
  from: number | null
}
export type CaseValue = {
  project: string
  name: string
  objective: string
  precondition: string
  /** Ids as text, as the menus have them. Empty for the usual choice. */
  state: string
  priority: string
  /** '0' for no folder. */
  folder: string
  labels: string
  /** null when the test case has steps. */
  script: string | null
  steps: StepValue[]
}
/** What someone typed, and what the test case said when they began. */
export type CaseDraft = { revision: string; base: CaseValue; value: CaseValue }

let steps = 0
export const newStep = (): StepValue => ({
  id: `new-${Date.now()}-${steps++}`,
  from: null,
  action: '',
  data: '',
  expected: '',
  calls: null,
  locked: [],
})

export const emptyCase = (project: string, folder = '0'): CaseValue => ({
  project,
  name: '',
  objective: '',
  precondition: '',
  state: '',
  priority: '',
  folder,
  labels: '',
  script: null,
  steps: [],
})

export const caseValue = (detail: ZephyrCaseDetail): CaseValue => ({
  project: detail.project,
  name: detail.name,
  objective: detail.objective,
  precondition: detail.precondition,
  state: String(detail.stateId ?? ''),
  priority: String(detail.priorityId ?? ''),
  folder: String(detail.folder ?? 0),
  labels: detail.labels.join(', '),
  script: detail.script,
  steps: detail.steps.map(({ action, data, expected, calls, locked }, index) => ({
    ...{ action, data, expected, calls, locked },
    id: `step-${index}`,
    from: index,
  })),
})

const isBlank = (step: StepValue) =>
  !step.calls && !step.action.trim() && !step.data.trim() && !step.expected.trim()
/** The steps worth saving. An empty one is only a place to type. */
export const written = (all: StepValue[]) => all.filter((step) => !isBlank(step))

const stepText = (all: StepValue[]) =>
  JSON.stringify(
    all.map(({ from, action, data, expected, calls }) => [
      from,
      calls,
      action.trim(),
      data.trim(),
      expected.trim(),
    ]),
  )
const sameSteps = (a: StepValue[], b: StepValue[]) => stepText(written(a)) === stepText(written(b))

export const labelList = (text: string) => [
  ...new Set(
    text
      .split(',')
      .map((label) => label.trim())
      .filter(Boolean),
  ),
]
const sameLabels = (a: string, b: string) => labelList(a).join() === labelList(b).join()

const texts = ['name', 'objective', 'precondition'] as const
const choices = ['state', 'priority', 'folder'] as const

/** What is different from before, and nothing else. */
export function caseChange(base: CaseValue, value: CaseValue): ZephyrCaseChange {
  const change: ZephyrCaseChange = {}
  for (const field of texts)
    if (value[field].trim() !== base[field].trim()) change[field] = value[field].trim()
  for (const field of choices)
    if (value[field] !== base[field] && value[field]) change[field] = Number(value[field])
  if (!sameLabels(base.labels, value.labels)) change.labels = labelList(value.labels)
  if (value.script !== null && value.script.trim() !== base.script?.trim())
    change.script = value.script
  else if (value.script === null && !sameSteps(base.steps, value.steps))
    change.steps = written(value.steps).map(({ from, action, data, expected }) => ({
      from,
      action,
      data,
      expected,
    }))
  return change
}

export const isChanged = (base: CaseValue, value: CaseValue) =>
  Object.keys(caseChange(base, value)).length > 0

/** Whether steps that are in Zephyr were taken out or put in another order. */
export function movesSteps(base: CaseValue, value: CaseValue) {
  const before = written(base.steps).map((step) => step.from)
  const after = written(value.steps).map((step) => step.from)
  return before.some((from, index) => after[index] !== from)
}

/**
 * Carries what was typed over to a newer version of the test case. Null when both changed the
 * steps, because then only a person can tell what should stay.
 */
export function rebase(draft: CaseDraft, detail: ZephyrCaseDetail): CaseDraft | null {
  if (draft.revision === detail.revision) return draft
  const { base, value } = draft
  const next = caseValue(detail)
  const merged = { ...next }
  for (const field of [...texts, ...choices])
    if (value[field] !== base[field]) merged[field] = value[field]
  if (!sameLabels(base.labels, value.labels)) merged.labels = value.labels
  const instructions = (all: CaseValue) =>
    all.script === null ? stepText(all.steps) : `script:${all.script}`
  const typed =
    value.script === null ? !sameSteps(base.steps, value.steps) : value.script !== base.script
  if (typed) {
    const none = (all: CaseValue) => all.script === null && !written(all.steps).length
    const already =
      next.script === null && value.script === null
        ? stepText(written(next.steps).map((step) => ({ ...step, from: null }))) ===
          stepText(written(value.steps).map((step) => ({ ...step, from: null })))
        : next.script?.trim() === value.script?.trim()
    if (!already) {
      if (instructions(next) !== instructions(base) && !(none(next) && none(base))) return null
      merged.script = value.script
      merged.steps = value.steps
    }
  }
  return { revision: detail.revision, base: next, value: merged }
}

export function moveStep(all: StepValue[], index: number, by: 1 | -1) {
  const next = [...all]
  const [step] = next.splice(index, 1)
  next.splice(index + by, 0, step!)
  return next
}

/** A day and time on this computer, as Zephyr wants to hear it. */
export function moment(day: string, time: string) {
  const date = new Date(`${day}T${time}`)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** Reads back something kept as text. Anything unexpected counts as nothing. */
export function parsed<T extends object>(text: string | null): T | null {
  try {
    const value = JSON.parse(text ?? 'null') as unknown
    return value && typeof value === 'object' ? (value as T) : null
  } catch {
    return null
  }
}

export type FillResult = {
  added: string[]
  /** Not in the cycle, so they can be tried again. */
  left: string[]
  /** Nobody knows whether these were added. */
  unsure: string[]
  reason: string
}
/** Adds tests one after another, because Zephyr limits how much it is asked at once. */
export async function fillCycle(
  tests: string[],
  add: (test: string) => Promise<void>,
  about: (cause: unknown) => { kind: string; message: string },
  progress: (done: number) => void,
  stopped: () => boolean,
): Promise<FillResult> {
  const result: FillResult = { added: [], left: [], unsure: [], reason: '' }
  for (const [index, test] of tests.entries()) {
    if (stopped()) {
      result.left.push(...tests.slice(index))
      break
    }
    progress(index)
    try {
      await add(test)
      result.added.push(test)
    } catch (cause) {
      const { kind, message } = about(cause)
      result.reason ||= message
      if (kind === 'unconfirmed') result.unsure.push(test)
      else result.left.push(test)
      // A test Zephyr won't take says nothing about the next one. A lost connection does.
      if (kind !== 'other') {
        result.left.push(...tests.slice(index + 1))
        break
      }
    }
  }
  return result
}
