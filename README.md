<div align="center">

<img src="apps/desktop/resources/icon.png" width="88" alt="" />

<h1>
  <picture>
    <source media="(prefers-color-scheme: light)" srcset=".github/assets/wordmark-light.svg" />
    <img src=".github/assets/wordmark-dark.svg" width="144" alt="inlark" />
  </picture>
</h1>

**A considered home for your email.**

This fork is rewriting the desktop client in **Rust and Tauri** with Gmail as
the first target. It uses the system WebView and connects to the mail provider
directly.

[Build from source](#build-from-source) · [Connect Gmail](#connect-an-account) · [Migration notes](docs/tauri-migration.md)

</div>

## What works in this build

- Connect one Gmail account, browse labels, and review and submit a plain-text
  message with To, Cc and Bcc.
- Press ⌘/Ctrl+K to search Gmail's All Mail (Inbox, Archive and Sent) by
  conversation. Use Filters or type Gmail search syntax, such as
  `from:amazon.com has:attachment newer_than:30d`. Opening a conversation keeps your search
  results in place. If Gmail doesn't expose All Mail over IMAP, the search stays
  in the current folder and says so.
- Reply, forward, mark read or unread, and archive messages without deleting them.
  Press Z or choose **Undo** to put archived or trashed mail back.
  Download or attach files explicitly.
- Switch between Classic, Focused, and Unread inbox views. Focused and Unread
  group Gmail messages on the current page without changing Gmail labels.
- Open Drafts in the sidebar to resume the draft saved on this device (macOS
  and Linux) or browse drafts stored in Gmail separately. Unconfirmed sends
  are never retried automatically.
- Set local follow-up reminders that return to the top of the inbox when due.
- Unsubscribe in one click when Gmail provides enough evidence that the sender
  supports it, without opening a web page.
- Schedule Gmail messages on macOS or Linux. The queue stays on this device;
  overdue messages send after you reopen the app and reconnect Gmail.
- Manage Contacts before or after signing into mail. The local address book
  supports labeled emails, phones, addresses and websites, birthdays, notes and
  tags. Preview vCard and Google-style CSV imports before adding contacts;
  matching email addresses and identical cards are skipped, not overwritten. Export
  the book to Downloads as vCard or CSV. There is no cloud sync.
- Create Projects for a connected Gmail account and link conversations from
  the reader. A project stores local links, not email bodies. Unlinking or
  deleting a project does not change Gmail.
- Connect App Store Connect to follow releases, customer reviews and TestFlight
  builds under Code → App Store. Read-only; see [the notes](docs/appstore-integration.md).
- Link GitHub repositories to Projects. Paste a public repository URL without
  signing in, or connect GitHub in Settings → Integrations to browse accessible
  repositories, including private ones. Use a fine-grained personal access token
  for your selected repositories with **Metadata: read-only** permission. Tokens
  stay in the system credential store; project links stay on this device.
- Open a linked repository to clone it to a chosen folder or connect an existing
  checkout. Review staged and unstaged diffs, stage files, commit, create branches,
  fetch, pull fast-forward updates, push a working branch, and create a draft pull
  request. Local changes refresh automatically. Private clones and pulls need
  **Contents: read**; pushing needs **Contents: write**, and creating pull requests
  needs **Pull requests: write** on the selected repository. Publishing is explicit.
  Rebase, merge conflicts, signed commits, Git LFS staging and submodule updates
  use your existing Git tools; inlark keeps the checkout available to those tools.
- Choose Codex (your local CLI) or Claude (your own Anthropic API key, stored in
  the system credential store) as the assistant. With Claude, requests go directly
  to the Anthropic API and are billed to your account. Repository coding tasks
  run in the assistant you chose: Claude uses the Claude Code CLI with its own
  sign-in (in a sandbox where supported, never committing or pushing), and Codex
  uses the Codex CLI.
- Enable the optional assistant command bar in the native Settings. It can show
  local CLI version and sign-in status. With mail context on, questions about
  email search the active account and include up to five matching message excerpts.
  Open the source emails from the answer, or turn off mail context for a text-only
  prompt. From an email, Ask Codex includes that message by default; you can preview
  or exclude it, then open a generated reply in the regular compose-and-review flow.
  Mail context is read-only and never includes attachments.
- Open Settings → Developer tools to check Git, Codex CLI, and Docker versions,
  check upstream releases, and install or update using a recognized package
  manager. Apple-managed Git opens the system installer or Software Update;
  other installations link to their official install guide. Docker release
  checks describe the CLI; Docker Desktop updates follow its bundled version.
- Open Settings → Containers to browse the current Docker context, search by
  name, image, or port, and start, stop, or restart containers. View the last
  200 log lines without leaving inlark. The list refreshes every 15 seconds;
  actions and logs stay bound to the context shown when selected.
- Connect to a generic JMAP server using its exact HTTPS session URL.

This is a work-in-progress fork, not a feature-equivalent release. No signed
installers have been published from this rewrite. Visit
[upstream inlark](https://github.com/inlark/inlark) for the previous desktop
client and its published releases.

For module ownership, dependency boundaries and extension points, see the
[architecture guide](docs/architecture.md). Run `pnpm test:architecture` to check them.

## Connect an account

Use a [Google app password](https://support.google.com/accounts/answer/185833)
for Gmail. Two-Step Verification must be enabled, and some Google accounts
do not allow app passwords. **Stay signed in on this device** saves your Gmail
login in macOS Keychain, Windows Credential Manager, or Linux Secret Service
and restores it when you reopen inlark. Turn it off for a session-only login;
**Disconnect** removes the saved sign-in. JMAP logins remain session-only.
Start with a test account: the direct Gmail connection has not been
validated against a live mailbox yet.

The [shared Google account foundation](docs/google-integration.md) adds native OAuth,
Gmail XOAUTH2 and Calendar API read/write adapters. Google application registration and
the onboarding/Calendar UI integration are the next steps; the current sign-in screen
continues to use app passwords.

## Subscribe to an external calendar

Gmail app-password sign-in connects mail only; it does not grant Google Calendar access.
Open **Calendar → Connect Google Calendar** for guided setup: open Google Calendar settings,
choose a calendar under **Settings for my calendars → Integrate calendar**, and paste its
**Secret address in iCal format** into inlark. This gives read-only access without making
your calendar public. See [Google's instructions](https://support.google.com/calendar/answer/37648).
Work or school administrators may disable secret iCal addresses.

For [iCloud](https://support.apple.com/guide/icloud/share-a-calendar-mm6b1a9479/icloud)
or [Outlook](https://support.microsoft.com/en-us/outlook/share-your-calendar-in-outlook-on-the-web),
open **Calendar → Calendars → + Other calendar** and paste a subscription link.
inlark fetches these read-only feeds when the desktop workspace opens and the saved copy is stale,
then every 15 minutes while inlark is open, including while reading mail. **Refresh now** forces
a check. Calendar shows connection, refresh, and failure status alongside your events.
The source controls what gets published and how soon the feed reflects changes.

Local events stay separate. Subscribed events cannot be edited from Inlark. Private
iCal links are access credentials: don't share them in messages or screenshots. iCloud
and Outlook published links may be readable by anyone who has the link; don't publish
a sensitive calendar just to connect it. The app keeps subscription links in its
local desktop profile and does not show or log them. This is not account sign-in or
two-way sync. Subscribed events display from the past year through the next two years,
up to 1,000 occurrences per calendar.

## Build from source

Install Rust, Node 24, the pinned pnpm version, and the
[Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS.
On Linux, you need the WebKitGTK 4.1 development libraries. On NixOS, the
development shell is available via `nix develop`.

```sh
pnpm install --frozen-lockfile
pnpm dev          # launch the Rust/Tauri desktop app
pnpm build        # build the workspace and desktop binary without packaging
pnpm bundle       # generate the platform's local test installer
pnpm dev:web      # browser demo, synthetic mail only
pnpm test
pnpm test:rust
```

Test installer targets are DEB (Linux), DMG (macOS), and NSIS (Windows). For
feature gaps, app data and draft behavior, see the
[migration notes](docs/tauri-migration.md).

## Support inlark

inlark is free and made by one person, with no ads, subscriptions or tracking. If you'd like to say thanks, you can [buy me a coffee](https://buymeacoffee.com/poeck). No account needed.

## Credits

inlark stands on the shoulders of two products that showed how good software can feel:

- **[Linear](https://linear.app)**, for its restraint, clear hierarchy and obsessive attention to detail, the bar for inlark's visual design.
- **[Superhuman](https://superhuman.com)**, for proving email can be fast, focused and driven from the keyboard, the bar for inlark's workflows.

inlark isn't affiliated with either. We just admire their work.

## License

Copyright © 2026 Paul Koeck. inlark is free software under the [GNU Affero General Public License v3](LICENSE) (`AGPL-3.0-only`). The bundled Inter font is under the [SIL Open Font License](packages/ui/src/fonts/OFL.txt); the outlined Hanken Grotesk wordmark is also under the [SIL Open Font License](packages/ui/src/fonts/HankenGrotesk-OFL.txt).

In Contacts → Active Subscriptions, Gmail users can scan up to 200 recent messages for mailing lists and send a verified one-click unsubscribe request to the displayed destination. The local directory distinguishes accepted, rejected, and unconfirmed requests from list discovery.
