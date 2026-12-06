import type { NativeSession } from '../../native-mail/contracts'

/** Account identity and granted capabilities only. Tokens are native-only. */
export type GoogleAccount = {
  id: string
  email: string
  capabilities: {
    mail: boolean
    calendarList: boolean
    calendarRead: boolean
    calendarWrite: boolean
  }
}
export type GoogleStatus = { configured: boolean; account: GoogleAccount | null }
export type GoogleConnection = { mail: NativeSession; account: GoogleAccount }
export type GoogleCalendar = {
  id: string
  summary: string
  accessRole: 'owner' | 'writer' | 'reader' | 'freeBusyReader'
  timeZone: string | null
  primary: boolean
  selected: boolean
}
export type GoogleEventTime = {
  date?: string
  /** RFC3339 with an explicit UTC offset. */
  dateTime?: string
  timeZone?: string
}
export type GoogleEvent = {
  id: string
  etag: string | null
  status: string | null
  summary: string | null
  description: string | null
  location: string | null
  start: GoogleEventTime | null
  end: GoogleEventTime | null
  recurringEventId: string | null
  originalStartTime: GoogleEventTime | null
  recurrence: string[]
}
export type GoogleEventDraft = {
  summary: string
  description: string
  location: string
  start: GoogleEventTime
  end: GoogleEventTime
}
export type GoogleCalendarPage = { items: GoogleCalendar[]; nextPageToken: string | null }
export type GoogleEventPage = {
  items: GoogleEvent[]
  nextPageToken: string | null
  /** Commit only after every page is durably applied, including cancelled-event tombstones. */
  nextSyncToken: string | null
}
export type GoogleEventTarget = { accountId: string; calendarId: string; eventId: string }

export interface GoogleIntegration {
  status(): Promise<GoogleStatus>
  connect(options?: { loginHint?: string; remember?: boolean }): Promise<GoogleConnection>
  cancelConnect(): Promise<void>
  /** Signs out the shared mail and Calendar connection. */
  disconnect(): Promise<void>
  calendars(accountId: string, pageToken?: string): Promise<GoogleCalendarPage>
  events(options: {
    accountId: string
    calendarId: string
    syncToken?: string
    pageToken?: string
  }): Promise<GoogleEventPage>
  event(target: GoogleEventTarget): Promise<GoogleEvent>
  /** Generate and retain eventId before the first attempt; reuse it on retries. */
  create(target: GoogleEventTarget, draft: GoogleEventDraft): Promise<GoogleEvent>
  update(target: GoogleEventTarget, etag: string, draft: GoogleEventDraft): Promise<GoogleEvent>
  delete(target: GoogleEventTarget, etag: string): Promise<void>
}
