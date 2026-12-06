import type { Invoke } from '../../native-mail/contracts'
import type { GoogleIntegration } from './contracts'

/** Construct in the composition root. Feature code consumes GoogleIntegration, never raw IPC. */
export function createGoogleIntegration(invoke: Invoke): GoogleIntegration {
  return {
    status: () => invoke('google_status'),
    connect: ({ loginHint, remember = true } = {}) =>
      invoke('google_connect', { ...(loginHint ? { loginHint } : {}), remember }),
    cancelConnect: () => invoke('google_cancel_connect'),
    disconnect: () => invoke('gmail_disconnect'),
    calendars: (accountId, pageToken) =>
      invoke('google_calendar_list', { accountId, ...(pageToken ? { pageToken } : {}) }),
    events: (options) => invoke('google_calendar_events', { ...options }),
    event: (target) => invoke('google_calendar_event', { ...target }),
    create: (target, draft) => invoke('google_calendar_create', { ...target, draft }),
    update: (target, etag, draft) => invoke('google_calendar_update', { ...target, etag, draft }),
    delete: (target, etag) => invoke('google_calendar_delete', { ...target, etag }),
  }
}

export const googleFailures = {
  not_configured: 'Google sign-in is not configured for this build.',
  not_connected: 'Connect this account with Google sign-in first.',
  missing_permission: 'This Google account has not granted the required permission.',
  sign_in_busy: 'A Google sign-in is already in progress.',
  cancelled: 'Google sign-in was canceled.',
  timed_out: 'Google sign-in timed out. Try again.',
  reauthorize: 'Sign in with Google again to reconnect this account.',
  network: 'Could not reach Google. Try again when your connection is available.',
  provider: 'Google could not complete this request.',
  invalid_input: 'Check the calendar request and try again.',
  conflict: 'This event changed in Google Calendar. Load its latest version before editing.',
  already_exists: 'An event with this identifier already exists. Check it before retrying.',
  not_found: 'This Google calendar or event is no longer available.',
  sync_expired: 'Google requires a fresh calendar sync.',
  rate_limited: 'Google is temporarily limiting requests. Try again later.',
  storage: 'Could not update your saved Google sign-in. Unlock your system credential store.',
  account_changed: 'The Google account changed while this request was running.',
} as const
export type GoogleFailure = keyof typeof googleFailures

export function googleFailure(error: unknown): GoogleFailure {
  return typeof error === 'string' && Object.hasOwn(googleFailures, error)
    ? (error as GoogleFailure)
    : 'provider'
}
