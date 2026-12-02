# Tauri/Rust migration

inlark has two desktop runtimes during migration. The existing Electron runtime is
the default daily-use client. The experimental Tauri runtime uses the Rust
backend directly rather than installing a Node sidecar.

## Run the native test workspace

Install Node and pnpm as specified by the repo, Rust, and the
[Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/).
On Debian and Ubuntu the native development libraries include
`libwebkit2gtk-4.1-dev` and `libxdo-dev`.

```sh
pnpm install --frozen-lockfile
pnpm dev:tauri
# Build a native binary without packaging or publishing:
pnpm build:tauri
```

Start with a disposable Gmail account. The Gmail path uses a
[Google app password](https://support.google.com/accounts/answer/185833), not your
regular Google password. Two-Step Verification must be on; some accounts don't
offer app passwords. OAuth is not available in this candidate.

For a generic JMAP account, select **Other JMAP provider** and enter the exact
HTTPS session URL plus its app password or API token. Both paths are intended
to show one connected session, browse and search folders, render mail as text
without loading remote images, and submit plain-text messages. A send with an
unconfirmed result is never silently retried.

The native app ID is `com.inlark.tauripreview`, separate from the Electron
profile. Signing in does not import passwords, accounts, drafts, addresses,
or cache data. Credentials are session-only; reconnect on restart. Disconnect
ends the native session. Real message data is not persisted in the sample cache.

Choose **Back to sample inbox** to use fixture data with no network or account.
Browser-only `pnpm --filter @inlark/desktop dev:tauri:renderer` shows the fixture
inbox, not a credential form. Do not enter live credentials in a browser fixture.

## Gmail inbox views

The Gmail Inbox starts in **Classic**, the dense chronological list; opening a
message reveals the reader, and closing it restores the full-width list. **Focused**
puts priority and people up front and collapses less urgent groups by default.
**Unread** opens the groups for new mail and folds messages marked as read into
**Seen**. Important and starred mail stays visible in its own group even after it
is read. A message appears in only one group.

Groups and counts describe the current page, not the full Gmail mailbox. Search
results and other folders are chronological. Sender priority and category can be
corrected in the reader for the current session; no Gmail flags, labels, or read
state are changed by these controls, and no metadata is sent to a classification
service. Starred shows existing Gmail stars; this build does not create pins.
Spark's [inbox views](https://sparkmailapp.com/help/manage-your-inbox/customize-your-inbox)
are design inspiration, not a service dependency.

## What is not part of this build

- Non-Gmail IMAP/SMTP, Microsoft Graph and provider OAuth.
- Attachments, durable drafts, rich compose, full threading, unified inbox,
  offline history, send recovery across restart, and OpenPGP.
- Packaged and signed installers, native account migration, notifications,
  startup integrations, and default mail handler support.

## Gates before changing the default desktop on main

| Gate                          | Evidence needed                                                                                                                                                             |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gmail network path            | Test the actual native window with a disposable Gmail account; verify login, inbox/labels, read/search, SMTP send, and Sent behavior. Keep a separate generic JMAP fixture. |
| Account and credential safety | No secrets in logs, WebView caches or app data; explicit migration plan; supported secure vaults, or a documented and deliberately chosen session-only model.               |
| Existing providers            | Decide how to handle Gmail accounts that disallow app passwords, and preserve or clearly gate non-Gmail account support before replacing the default.                       |
| Data and recovery             | Prove durable drafts, duplicate-send prevention and ambiguous-send recovery across restarts before recommending everyday use.                                               |
| Distribution                  | Verify native desktop behavior on macOS, Windows and Linux, build package artifacts, and keep a documented rollback path.                                                   |

The Electron runtime remains the reference for these checks. Keep parallel desktop
entry points until supported operations and limits are explicit and testable.
