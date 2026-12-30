import type { JiraNews, JiraServices } from './contracts'

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>

/** Lets the native side call `receive` whenever it has something to say. */
type Channel = <T>(receive: (value: T) => void) => unknown

export function createJiraServices(invoke: Invoke, channel: Channel): JiraServices {
  return {
    status: () => invoke('jira_status'),
    connect: (site, email, token) => invoke('jira_connect', { site, email, token }),
    disconnect: () => invoke('jira_disconnect'),
    tickets: (query) => invoke('jira_tickets', { query }),
    ticket: (key) => invoke('jira_ticket', { key }),
    image: async (id, thumbnail) =>
      new Uint8Array(await invoke<ArrayBuffer | number[]>('jira_image', { id, thumbnail })),
    media: (attachments) => invoke('jira_media', { attachments }),
    comments: (key, start) => invoke('jira_comments', { key, start }),
    comment: (key, parts, internal) => invoke('jira_comment', { key, parts, internal }),
    people: (key, text) => invoke('jira_people', { key, text }),
    transitions: (key) => invoke('jira_transitions', { key }),
    transition: (key, id, resolution) =>
      invoke('jira_transition', { key, id, resolution: resolution ?? null }),
    watch: (key, watching) => invoke('jira_watch', { key, watching }),
    assignToMe: (key) => invoke('jira_assign_to_me', { key }),
    boards: (text, start, project) =>
      invoke('jira_boards', { text, start, project: project ?? null }),
    board: (id) => invoke('jira_board', { id }),
    sprints: (board) => invoke('jira_sprints', { board }),
    branches: (id) => invoke('jira_branches', { id }),
    teams: () => invoke('jira_teams'),
    releases: () => invoke('jira_releases'),
    releaseNames: (text) => invoke('jira_release_names', { text }),
    relations: () => invoke('jira_relations'),
    link: (key, other, { kind, outward }) => invoke('jira_link', { key, other, kind, outward }),
    unlink: (key, link) => invoke('jira_unlink', { key, link }),
    labels: (text) => invoke('jira_labels', { text }),
    label: (key, label, add) => invoke('jira_label', { key, label, add }),
    listenForNews: async (receive) =>
      invoke('jira_alerts_listen', { news: channel<JiraNews[]>(receive) }),
    setAlerts: (on, every) => invoke('jira_alerts_set', { on, every }),
    testAlert: () => invoke('jira_alerts_test'),
    open: (url) => invoke('open_mail_link', { url }),
  }
}
