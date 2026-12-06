# Shared Google account foundation

Google OAuth is the shared authorization boundary for Gmail and Google Calendar. The
native implementation can obtain one grant, use it with Gmail's existing IMAP/SMTP
adapters through XOAUTH2, and access the Calendar API. Current onboarding still uses app
passwords. Google sign-in and API-backed Calendar UI are the next integration steps.

## Module boundaries

| Module                                 | Responsibility                                                                                         |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `src-tauri/src/google/oauth.rs`        | System-browser consent, random state, PKCE S256, ephemeral loopback callback, cancellation and timeout |
| `src-tauri/src/google/auth.rs`         | Client configuration, granted capabilities and shared token refresh                                    |
| `src-tauri/src/google/http.rs`         | Fixed HTTPS endpoints, bounded responses and URL-free failure codes                                    |
| `src-tauri/src/google/calendar.rs`     | Calendar discovery, event pages/tombstones, create and conditional update/delete                       |
| `src-tauri/src/gmail/google_auth.rs`   | Existing Gmail identity, XOAUTH2, secure storage and account lifetime                                  |
| `src-tauri/src/google_commands.rs`     | IPC adapters; HTTP and credential work runs on blocking workers                                        |
| `src/renderer/src/integrations/google` | Typed, injectable port for future onboarding and Calendar features                                     |

Construct `createGoogleIntegration(invoke)` in the desktop composition root when wiring
the feature. Components consume `GoogleIntegration`; they do not construct platform clients.
`connect()` returns the ordinary mail session and the same account's Google capabilities.
Its account ID matches app-password sign-in, preserving account-scoped drafts and mail
caches. `gmail_restore` restores either credential type. `gmail_disconnect` signs out the
shared connection. An iCal subscription remains read-only and separate.

Access tokens, refresh tokens, client secrets, authorization codes and PKCE verifiers never
cross IPC. Refresh tokens use the existing profile-isolated OS credential store. Session-only
connections retain tokens in memory and disable restoration. Old app-password entries remain
readable. Saves and sign-out are serialized so a late refresh cannot recreate saved credentials.
A rotated refresh token survives a temporary OS-store failure in memory; token use remains
blocked until its save succeeds.

## Google application registration

Create a Google OAuth client with application type **Desktop app**, configure its consent
screen and development test users, and enable the **Google Calendar API** for that project.
Supply configuration to the native process, or to the Rust build for packaged builds:

```sh
export INLARK_GOOGLE_CLIENT_ID='your-client.apps.googleusercontent.com'
export INLARK_GOOGLE_CLIENT_SECRET='your-desktop-client-secret'
```

The desktop client secret is optional in the implementation; supply the value from Google's
desktop-client registration when required by the token endpoint. It never appears in an
authorization URL or the renderer. Each sign-in uses the system browser and a fresh
`http://127.0.0.1:<ephemeral-port>/` callback. No hosted redirect service is needed.
`google_status` reports `configured: false` without valid client configuration; callers must
hide or explain unavailable sign-in in that state. No Google client was registered here.

The consent request asks for:

| Scope                                                            | Purpose                                                          |
| ---------------------------------------------------------------- | ---------------------------------------------------------------- |
| `https://www.googleapis.com/auth/userinfo.email`                 | Identify the verified Google account                             |
| `https://mail.google.com/`                                       | Gmail IMAP and SMTP, including current mail organization actions |
| `https://www.googleapis.com/auth/calendar.calendarlist.readonly` | Discover calendars and access roles                              |
| `https://www.googleapis.com/auth/calendar.events`                | Read, create, edit and delete events                             |

Google may grant a subset. Capabilities come from the token response, not the requested
scope list. Calendar writes are rejected locally without write access; Google additionally
enforces each calendar's access role. One refresh serves mail and Calendar callers.
Existing app-password users need a Google authorization before API calendar access is available.

## Sync and write contracts

- List calendars and events page by page. Preserve both sync and page cursors on subsequent
  pages. Initial and incremental event requests use identical options, retain recurrence and
  include deleted-event tombstones.
- Apply all pages and tombstones to an account-and-calendar-scoped store before saving
  `nextSyncToken`. A missing token is not a completed sync. On `sync_expired`, build a full
  replacement sync before changing the visible cached calendar.
- Generate a UUID without hyphens before creating an event and retain it across retries.
  On `already_exists`, retrieve that ID and verify the event before reporting success.
  The adapter does not blindly replay writes.
- Updates and deletes require the last seen strong ETag. On `conflict`, fetch the latest
  event and reconcile the edit; never retry with an unconditional write.
- All-day ends are exclusive. Timed writes require RFC3339 timestamps with an explicit
  offset. PATCH preserves unrelated event fields and explicitly clears the unused time
  representation when switching between timed and all-day events.
- The initial write model excludes attendees, attachments and recurring-series controls.
  These need explicit product flows. Writes currently suppress guest notification updates.

The provider and IPC foundation is registered and tested. The account picker, event
projection, durable API-event cache, sync scheduler, conflict UI and offline write queue are
future work. Current local events remain local. Live authorization, refresh across a real
restart and provider writes need validation once application registration is supplied.

References: [Desktop OAuth](https://developers.google.com/identity/protocols/oauth2/native-app),
[Gmail XOAUTH2](https://developers.google.com/workspace/gmail/imap/xoauth2-protocol),
[Calendar scopes](https://developers.google.com/workspace/calendar/api/auth),
[incremental sync](https://developers.google.com/workspace/calendar/api/guides/sync),
[conditional writes](https://developers.google.com/workspace/calendar/api/guides/version-resources).
