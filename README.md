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
- Enable the optional Codex command bar in the native Settings. It can show
  local CLI version and sign-in status, and invoke the CLI's built-in updater
  when supported on macOS or Linux. By default the command bar sends only the
  prompt. From an email, you can preview and include that message’s text, then
  open a generated reply in the regular compose-and-review flow.
- Connect to a generic JMAP server using its exact HTTPS session URL.

This is a work-in-progress fork, not a feature-equivalent release. No signed
installers have been published from this rewrite. Visit
[upstream inlark](https://github.com/inlark/inlark) for the previous desktop
client and its published releases.

## Connect an account

Use a [Google app password](https://support.google.com/accounts/answer/185833)
for Gmail. Two-Step Verification must be enabled, and some Google accounts
do not allow app passwords. The native app does not keep credentials after
you quit. Start with a test account: the direct Gmail connection has not been
validated against a live mailbox yet.

## Subscribe to an external calendar

Open **Calendar → Calendars → + Subscribe**. Name the calendar and paste a subscription
link from [Google Calendar](https://support.google.com/calendar/answer/37648),
[iCloud](https://support.apple.com/guide/icloud/share-a-calendar-mm6b1a9479/icloud),
or [Outlook](https://support.microsoft.com/en-us/outlook/share-your-calendar-in-outlook-on-the-web).
Inlark fetches these read-only feeds when Calendar opens and the saved copy is stale, or
every 15 minutes while the Calendar view is open. **Refresh now** forces a check. The
source controls what gets published and how soon the feed reflects changes.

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
