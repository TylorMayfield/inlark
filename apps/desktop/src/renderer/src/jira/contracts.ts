export type JiraStage = 'todo' | 'active' | 'done'
export type JiraStatus = { name: string; stage: JiraStage }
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
}
export type JiraTicketPage = { tickets: JiraTicket[]; next: string | null }

/** A node of Jira's document format. Everything in it comes from other people. */
export type JiraNode = {
  type?: string
  text?: string
  content?: JiraNode[]
  attrs?: Record<string, unknown>
  marks?: { type?: string; attrs?: Record<string, unknown> }[]
}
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
  related: { relation: string; key: string; summary: string; status: JiraStatus }[]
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
export type JiraCommentPage = { comments: JiraComment[]; total: number; next: number | null }
export type JiraTransition = {
  id: string
  name: string
  to: JiraStatus
  resolutions: { id: string; name: string }[]
  needs: string[]
}

export type JiraView = 'mine' | 'watching' | 'reported'
export type JiraQuery = {
  view?: JiraView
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
  comment: (key: string, text: string, internal: boolean) => Promise<JiraComment>
  transitions: (key: string) => Promise<JiraTransition[]>
  transition: (key: string, id: string, resolution?: string) => Promise<JiraTicket>
  watch: (key: string, watching: boolean) => Promise<JiraTicket>
  assignToMe: (key: string) => Promise<JiraTicket>
  open: (url: string) => Promise<void>
}
