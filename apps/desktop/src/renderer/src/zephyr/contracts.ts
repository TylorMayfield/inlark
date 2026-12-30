import type { JiraPerson, JiraTicket } from '../jira/contracts'

// Lists, cycles, test cases and runs are also kept on disk. When their shape changes, raise the
// version in saved.ts.

export type ZephyrOutcome = 'todo' | 'active' | 'pass' | 'fail' | 'blocked' | 'other'
export type ZephyrStatus = { id: number; name: string; outcome: ZephyrOutcome }
export type ZephyrProject = { key: string; name: string | null; mine: boolean }

/** One planned or finished run of a test case. */
export type ZephyrTest = {
  id: string
  /** The test case, such as SHOP-T12. */
  case: string
  name: string
  project: string
  status: ZephyrStatus
  cycle: { key: string; name: string } | null
  assignee: JiraPerson | null
  ranBy: JiraPerson | null
  ended: string | null
  url: string
}
export type ZephyrFailed = { project: string; reason: string }
export type ZephyrTestList = {
  tests: ZephyrTest[]
  /** Set when there was too much to read: only tests changed in this many days are here. */
  days: number | null
  failed: ZephyrFailed[]
}
export type ZephyrCycle = {
  key: string
  name: string
  project: string
  status: ZephyrStatus | null
  owned: boolean
  start: string | null
  end: string | null
  url: string
}
export type ZephyrCycleList = { cycles: ZephyrCycle[]; failed: ZephyrFailed[] }
export type ZephyrCycleTests = { tests: ZephyrTest[]; more: boolean }
/** A picture inside a text, which has `[picture]` in its place. */
export type ZephyrPicture = {
  /** Which `[picture]` of the text it is, counted from 0. */
  at: number
  src: string
  name: string
  width: number | null
  height: number | null
}
/** The pictures of several texts, by the name of the text. */
export type ZephyrPictures<Name extends string> = Partial<Record<Name, ZephyrPicture[]>>
export type ZephyrStep = {
  id: string | null
  action: string
  data: string
  expected: string
  actual: string
  /** Changing it here would lose its formatting or pictures. */
  actualLocked: boolean
  pictures: ZephyrPictures<'action' | 'data' | 'expected' | 'actual'>
  status: ZephyrStatus | null
}
export type ZephyrTestDetail = ZephyrTest & {
  objective: string
  precondition: string
  /** Instructions written as text instead of steps. */
  script: string | null
  steps: ZephyrStep[]
  stepsLocked: boolean
  comment: string
  commentLocked: boolean
  pictures: ZephyrPictures<'objective' | 'precondition' | 'script' | 'comment'>
  tickets: JiraTicket[]
  /** Linked tickets that Jira didn't show. */
  hiddenTickets: number
  choices: ZephyrStatus[]
}
export type ZephyrStepChange = {
  index: number
  step: string | null
  status?: number
  actual?: string
}
export type ZephyrFolder = {
  id: number
  parent: number | null
  name: string
  index: number
  project: string
}
/** A test case, whether or not anyone is to run it. */
export type ZephyrCase = {
  key: string
  name: string
  project: string
  folder: number | null
  /** Such as Draft or Approved. */
  state: string | null
  priority: string | null
  labels: string[]
  owner: JiraPerson | null
  /** How it last went, in any cycle and for anyone. */
  last: ZephyrStatus | null
  lastAt: string | null
}
export type ZephyrLibrary = {
  folders: ZephyrFolder[]
  cases: ZephyrCase[]
  /** Projects with more test cases than were read. */
  more: string[]
  /** Results older than this many days are not known. */
  days: number | null
  failed: ZephyrFailed[]
}
export type ZephyrCaseDetail = ZephyrCase & {
  objective: string
  precondition: string
  script: string | null
  steps: ZephyrCaseStep[]
  tickets: JiraTicket[]
  hiddenTickets: number
  runs: ZephyrTest[]
  moreRuns: boolean
  url: string
  /** What to say when saving, so that nobody else's change is written over. */
  revision: string
  stateId: number | null
  priorityId: number | null
  pictures: ZephyrPictures<'objective' | 'precondition' | 'script'>
  /** Which texts have formatting or pictures that a change here would lose. */
  locked: ('objective' | 'precondition' | 'script')[]
}
export type ZephyrCaseStep = {
  action: string
  data: string
  expected: string
  /** Another test case whose steps are run here. */
  calls: string | null
  pictures: ZephyrPictures<'action' | 'data' | 'expected'>
  locked: ('action' | 'data' | 'expected')[]
}
/** What to write in a test case. Whatever is left out stays as it is. */
export type ZephyrCaseChange = {
  name?: string
  objective?: string
  precondition?: string
  state?: number
  priority?: number
  /** 0 takes it out of its folder. */
  folder?: number
  labels?: string[]
  script?: string
  /** `from` is where a step was before, or null for a new one. */
  steps?: { from: number | null; action: string; data: string; expected: string }[]
}
export type ZephyrSaved = {
  key: string
  /** Missing when it was saved but could not be read again. */
  detail: ZephyrCaseDetail | null
  /** Set when only a part was saved, with the reason. */
  problem: string | null
}
export type ZephyrCycleDraft = {
  project: string
  name: string
  description: string
  start: string | null
  end: string | null
  folder: number | null
}
export type ZephyrRunDraft = {
  case: string
  cycle: string
  status: number
  comment: string
  /** When it was run, or null for just now. */
  ended: string | null
}
/** What a project offers to choose from in one of the forms. */
export type ZephyrOptions = {
  states: ZephyrStatus[]
  priorities: { id: number; name: string }[]
  folders: ZephyrFolder[]
  results: ZephyrStatus[]
}
export type ZephyrView = 'mine' | 'recent' | 'cycles' | 'library'

export type ZephyrServices = {
  status: () => Promise<{ site: string } | null>
  connect: (token: string) => Promise<{ site: string }>
  disconnect: () => Promise<void>
  projects: () => Promise<ZephyrProject[]>
  mine: (projects: string[]) => Promise<ZephyrTestList>
  cycles: (projects: string[]) => Promise<ZephyrCycleList>
  cycle: (key: string) => Promise<ZephyrCycleTests>
  library: (projects: string[]) => Promise<ZephyrLibrary>
  case: (key: string) => Promise<ZephyrCaseDetail>
  test: (id: string) => Promise<ZephyrTestDetail>
  picture: (src: string) => Promise<Uint8Array>
  result: (id: string, status: number) => Promise<ZephyrTestDetail>
  comment: (id: string, text: string) => Promise<ZephyrTestDetail>
  steps: (id: string, changes: ZephyrStepChange[]) => Promise<ZephyrTestDetail>
  recent: (projects: string[]) => Promise<ZephyrTestList>
  options: (project: string, form: 'case' | 'cycle' | 'run') => Promise<ZephyrOptions>
  createCase: (project: string, change: ZephyrCaseChange) => Promise<ZephyrSaved>
  saveCase: (key: string, revision: string, change: ZephyrCaseChange) => Promise<ZephyrSaved>
  createCycle: (draft: ZephyrCycleDraft) => Promise<ZephyrCycle>
  /** Puts a test case in a cycle, for someone to run. */
  plan: (cycle: string, test: string, assign: boolean) => Promise<void>
  logRun: (draft: ZephyrRunDraft) => Promise<ZephyrTestDetail>
  open: (url: string) => Promise<void>
}
