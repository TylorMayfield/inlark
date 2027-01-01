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
- Send in one step. For five seconds, Z or **Undo** brings the message back exactly as it was.
- Use single keys on the open or focused message: E archives, R replies, A replies to
  everyone, S stars, and U switches between read and unread. Opening a message marks it read.
  Download or attach files explicitly.
- Read with the list beside the open email. J and K open the next and previous one, E
  archives and moves on, and Esc closes it. Small windows show one at a time, and the
  sidebar slides over when you press ⌘/Ctrl+\ or its button.
- Find real conversations. Press / to search all Gmail mail: people come first, with
  newsletters and automated mail one click away under Everything. Type a name to see
  everything with that person. The open email, or the reply being written, stays put.
- See important Gmail first: replies, people you've emailed, and automated mail that
  needs action, each with the reason it's there. Updates and newsletters are grouped
  by sender below. Right-click a message to correct its sender. Switch to All mail or
  Unread at any time. Gmail labels never change.
- Open Drafts in the sidebar to resume the drafts saved on this device (macOS
  and Linux) or browse drafts stored in Gmail separately. Unconfirmed sends
  are never retried automatically.
- Set local follow-up reminders that return to the top of the inbox when due.
- Unsubscribe in one click when Gmail provides enough evidence that the sender
  supports it, without opening a web page.
- See who fills your Gmail inbox in Contacts → Senders, and clear a sender out in
  one go: archive everything from them, unsubscribe, and keep new mail out of the
  inbox while inlark is open. Starred mail stays, and archiving can be undone.
- Schedule Gmail messages on macOS or Linux. The queue stays on this device;
  overdue messages send after you reopen the app and reconnect Gmail.
- Manage Contacts before or after signing into mail. The local address book
  supports labeled emails, phones, addresses and websites, birthdays, notes and
  tags. Preview vCard and Google-style CSV imports before adding contacts;
  matching email addresses and identical cards are skipped, not overwritten. Export
  the book to Downloads as vCard or CSV. There is no cloud sync.
- Follow your Jira Cloud tickets in the Jira tab: what's assigned to you, what you watch,
  and what you reported. Images show inside descriptions, comments and attachments. Open any board as columns, with its running sprint, or see what a
  team is working on, and star the ones you use to keep them in the sidebar. See everything in a
  release across projects, with what is done and what is left, and combine releases that teams name differently. Search every ticket, comment, change status, link tickets,
  open or copy the GitHub branch with a ticket's code,
  edit labels, watch, and assign tickets to yourself. Get an alert when someone else changes or
  comments on a ticket you watch, on any tab. Add your Atlassian API key there or in Settings → Integrations;
  it is kept in your system's credential store. Creating tickets isn't supported yet.
- Keep notes and a wiki in the Notes tab: pages inside pages, tables, pictures, videos and PDFs in the text,
  and links with `[[` to other pages, contacts, Jira tickets, Zephyr tests and emails. Notes are plain Markdown files on your computer and work
  offline. Connect an S3 bucket of your own in Settings → Integrations to back them up and have
  them on your other computers.
- Keep your Raindrop.io bookmarks in the Raindrop tab: browse collections and tags, search, and paste a
  link to save it. Edit the title, note, tags and collection in the list, and delete with a way back.
  Right-click a link in an email or a note to save it, and link to a bookmark in a note with `[[`. Add
  your own Raindrop test token there or in Settings → Integrations; it is kept in your system's
  credential store. Highlights, files and managing collections beyond creating them aren't supported yet.
- Run your Zephyr tests in the Zephyr tab, beside Jira: the tests assigned to you, the test
  cycles of your projects, and all test cases by folder, with search and filters. Record results for a test or its steps, write what happened, comment,
  and open linked tickets. Write and edit test cases, create test cycles and fill them with tests, log a
  run of any test, and see everyone's runs of the last two weeks. It works with Zephyr Cloud (formerly Zephyr Scale), needs a connected
  Jira, and has its own key, added there or in Settings → Integrations. Tests are kept on your computer so the tab opens right
  away, until you disconnect Zephyr or change your Jira account. Zephyr Squad and Zephyr
  Essential use other APIs and aren’t supported. Pictures in tests are shown where Zephyr lets the key load them; the others are named and open in Jira.
- Create Projects for a connected Gmail account and link conversations from
  the reader. A project stores local links, not email bodies. Unlinking or
  deleting a project does not change Gmail.
- Choose Codex (your local CLI) or Claude (your own Anthropic API key, stored in
  the system credential store) as the assistant. With Claude, requests go directly
  to the Anthropic API and are billed to your account.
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

## Add events from emails

When an email carries an `.ics` invite or booking, the event appears above the message with
**Add to calendar**. It is saved to inlark's own calendar on this device, like other local events,
and is not added to Google Calendar. When the invite names your address, **Accept** and **Decline**
send the organizer an answer after five seconds, during which you can undo it; accepting also saves
the event, and declining removes it. Adding an event on its own does not reply. Emails that
move or cancel an event offer to update or remove what was saved. Repeating events are added as
separate dates, up to a year ahead and 100 dates.

## Build from source

Install Rust, Node 24, the pinned pnpm version, and the
[Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS.
On Linux, you need the WebKitGTK 4.1 and OpenSSL development libraries. On Windows,
you also need Perl, which builds OpenSSL for the encrypted search copy. On NixOS, the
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

On a Mac with a Developer ID certificate, `pnpm update:mac` installs inlark in Applications. Run it
again after a change, and the open app offers **Restart to update**.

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
