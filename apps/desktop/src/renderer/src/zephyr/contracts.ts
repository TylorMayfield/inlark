import type { JiraPerson, JiraTicket } from '../jira/contracts'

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
export type ZephyrStep = {
  id: string | null
  action: string
  data: string
  expected: string
  actual: string
  /** Changing it here would lose its formatting or pictures. */
  actualLocked: boolean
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
  steps: { action: string; data: string; expected: string; calls: string | null }[]
  tickets: JiraTicket[]
  hiddenTickets: number
  runs: ZephyrTest[]
  moreRuns: boolean
  url: string
}
export type ZephyrView = 'mine' | 'cycles' | 'library'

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
  result: (id: string, status: number) => Promise<ZephyrTestDetail>
  comment: (id: string, text: string) => Promise<ZephyrTestDetail>
  steps: (id: string, changes: ZephyrStepChange[]) => Promise<ZephyrTestDetail>
  open: (url: string) => Promise<void>
}
