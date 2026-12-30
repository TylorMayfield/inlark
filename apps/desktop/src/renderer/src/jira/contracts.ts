export type JiraStage = 'todo' | 'active' | 'done'
export type JiraStatus = { id?: string; name: string; stage: JiraStage }
export type JiraPerson = { id: string; name: string; me: boolean }
export type JiraAccount = { site: string; id: string; name: string; email: string }

export type JiraTicket = {
  id: string
  key: string
  url: string
  summary: string
  status: JiraStatus
  kind: string
  project: string
  priority: string | null
  assignee: JiraPerson | null
  reporter: JiraPerson | null
  created: string
  updated: string
  /** A calendar day, such as 2026-12-31. */
  due: string | null
  watching: boolean
  /** Customers can see public comments on these tickets. */
  serviceDesk: boolean
  releases: JiraRelease[]
}
/** A release as one project plans it. */
export type JiraRelease = {
  name: string
  /** A calendar day, planned or past. */
  date: string | null
  released: boolean
}
/** Every project's release of the same name, taken together. */
export type JiraReleaseName = JiraRelease & {
  projects: string[]
  /** It has tickets assigned to or reported by the person. */
  mine: boolean
}
export type JiraTicketPage = {
  tickets: JiraTicket[]
  next: string | null
  /** Release names that were asked for but that Jira doesn't have any more. */
  missing?: string[]
}

/** A node of Jira's document format. Everything in it comes from other people. */
export type JiraNode = {
  type?: string
  text?: string
  content?: JiraNode[]
  attrs?: Record<string, unknown>
  marks?: { type?: string; attrs?: Record<string, unknown> }[]
}
export type JiraRelated = {
  relation: string
  key: string
  summary: string
  status: JiraStatus
  /** Set for links people can remove, unlike a parent or subtask. */
  link: { id: string; kind: string; outward: boolean } | null
}
/** One end of a kind of link, such as "blocks" or "is blocked by". */
export type JiraRelation = { kind: string; outward: boolean; name: string }
export type JiraAttachment = {
  id: string
  name: string
  size: number
  /** A picture the app can show by itself. */
  image: boolean
}
export type JiraTicketDetail = JiraTicket & {
  description: JiraNode | null
  labels: string[]
  related: JiraRelated[]
  attachments: JiraAttachment[]
}
export type JiraComment = {
  id: string
  author: JiraPerson | null
  created: string
  edited: boolean
  internal: boolean
  body: JiraNode | null
}
/** Newest first. */
/** A stretch of a written comment, and whom or what it tags. */
export type JiraCommentPart = {
  text: string
  person?: { id: string; name: string }
  /** A ticket's key. */
  ticket?: string
}
export type JiraCommentPage = { comments: JiraComment[]; total: number; next: number | null }
export type JiraTransition = {
  id: string
  name: string
  to: JiraStatus
  resolutions: { id: string; name: string }[]
  needs: string[]
}

export type JiraView = 'mine' | 'watching' | 'reported'
export type JiraBoardName = { id: string; name: string; project: string | null }
export type JiraBoard = {
  /** Empty when Jira doesn't share the board's setup with this person. */
  columns: { name: string; statuses: string[] }[]
  /** The sprints running now. */
  sprints: { id: string; name: string; end: string | null }[]
}
/** Any sprint of a board. An upcoming one can be without dates. */
export type JiraBoardSprint = {
  id: string
  name: string
  state: 'closed' | 'active' | 'future'
  start: string | null
  end: string | null
}
export type JiraBranch = {
  name: string
  repository: string
  /** Null when only a finished pull request names the branch, as it is usually deleted. */
  url: string | null
  pull: {
    /** As the code host writes it, such as #12. */
    id: string
    title: string
    url: string
    state: 'open' | 'draft' | 'merged' | 'closed'
  } | null
}
export type JiraBranches = {
  branches: JiraBranch[]
  /** Some of them could not be read. */
  incomplete: boolean
}
export type JiraTeam = { id: string; name: string; mine: boolean }
/** A board, team or release, or without an id the list to pick one from. A release's id is its name. */
export type JiraPlace = { kind: 'board' | 'team' | 'release'; id?: string; name: string }
export type JiraQuery = {
  view?: JiraView
  board?: string
  /** Of the board: only what is in these. */
  sprints?: string[]
  team?: string
  /** The names a release goes by. */
  release?: string[]
  text?: string
  /** Only tickets assigned to, reported by or watched by the person. */
  involved?: boolean
  openOnly?: boolean
  page?: string
}
/** What a failed request rejects with. */
export type JiraError = {
  kind: 'signIn' | 'network' | 'unconfirmed' | 'other'
  message: string
}

/** What others did on a watched ticket. Without a key it is about the alerts themselves. */
export type JiraNews = { key: string; title: string; text: string }

export type JiraServices = {
  status: () => Promise<JiraAccount | null>
  connect: (site: string, email: string, token: string) => Promise<JiraAccount>
  disconnect: () => Promise<void>
  tickets: (query: JiraQuery) => Promise<JiraTicketPage>
  ticket: (key: string) => Promise<JiraTicketDetail>
  image: (id: string, thumbnail: boolean) => Promise<Uint8Array>
  /** Which attachment each picture named in a ticket's text belongs to. */
  media: (attachments: string[]) => Promise<Record<string, string>>
  comments: (key: string, start: number) => Promise<JiraCommentPage>
  comment: (key: string, parts: JiraCommentPart[], internal: boolean) => Promise<JiraComment>
  /** People who can see a ticket and match what is typed. */
  people: (key: string, text: string) => Promise<JiraPerson[]>
  transitions: (key: string) => Promise<JiraTransition[]>
  transition: (key: string, id: string, resolution?: string) => Promise<JiraTicket>
  watch: (key: string, watching: boolean) => Promise<JiraTicket>
  assignToMe: (key: string) => Promise<JiraTicket>
  boards: (
    text: string,
    start: number,
    project?: string,
  ) => Promise<{ boards: JiraBoardName[]; next: number | null }>
  board: (id: string) => Promise<JiraBoard>
  /** In the order they were or will be worked on. */
  sprints: (board: string) => Promise<JiraBoardSprint[]>
  /** Takes the ticket's id, not its key. */
  branches: (id: string) => Promise<JiraBranches>
  teams: () => Promise<JiraTeam[]>
  releases: () => Promise<JiraReleaseName[]>
  releaseNames: (text: string) => Promise<string[]>
  relations: () => Promise<JiraRelation[]>
  link: (
    key: string,
    other: string,
    relation: Pick<JiraRelation, 'kind' | 'outward'>,
  ) => Promise<JiraTicketDetail>
  unlink: (key: string, link: string) => Promise<JiraTicketDetail>
  labels: (text: string) => Promise<string[]>
  label: (key: string, label: string, add: boolean) => Promise<JiraTicketDetail>
  listenForNews: (receive: (news: JiraNews[]) => void) => Promise<void>
  /** Checks watched tickets every so many minutes, or never by itself at 0. */
  setAlerts: (on: boolean, every: number) => Promise<void>
  testAlert: () => Promise<void>
  open: (url: string) => Promise<void>
}
