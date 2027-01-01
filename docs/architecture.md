# Architecture

inlark is a modular desktop application. Keep account data, protocol work, and persistence
on the device. Features share explicit contracts and small, focused modules; they do not
need separate services or a hosted backend to be independently testable.

## Workspace boundaries

| Area                                                                 | Responsibility                                                        | Dependency direction                                                             |
| -------------------------------------------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `packages/core`                                                      | Shared mail model, validation, errors and discovery                   | No application, UI, React or desktop runtime dependencies                        |
| `packages/mime`, `packages/imap`, `packages/jmap`, `packages/crypto` | Protocol, MIME and encryption implementations for the original client | Shared packages through their public exports; no UI or application imports       |
| `packages/ui`                                                        | Generic controls, icons, typography and appearance                    | No mail or application knowledge                                                 |
| `apps/desktop/src-tauri/src`                                         | Native commands, provider connections and device storage              | Command adapters call domain and storage modules; they do not own React behavior |
| `apps/desktop/src/renderer/src/native-mail`                          | Native mail contracts, feature modules and workspace composition      | Workspace → features → shared contracts, query helpers and injected services     |
| `apps/marketing`                                                     | Public website                                                        | Independent of desktop account state and runtime                                 |

The Rust/Tauri desktop is the active native path. `src/main`, `src/preload`, `App.tsx`,
and the original provider packages also support the previous client and sample inbox.
Keep the paths distinct while migration continues; do not extend the native workspace
by reaching back into the old Electron service.

## Native mail composition

`JmapWorkspace.tsx` is the composition root. It creates the platform adapters once,
restores a connection and its cache, and mounts the workspace. It also keeps the calendar
and offline contacts entry points available. It does not implement composing, reading,
attachment downloads, queue processing or reminder polling.

`native-mail/contracts.ts` defines data shapes and explicit service interfaces:

- `NativeMailClient` is the common connect, browse, read, identity and send contract.
- `NativeGmailClient` adds Gmail operations such as thread retrieval and mail mutations.
- `NativeDraftStore`, `NativeScheduleStore` and `NativeFollowUpStore` separate device
  persistence and feature operations from ordinary mailbox access.
- `NativeMailServices` groups the ports supplied to one workspace instance.

`createNativeMailServices(invoke)` wires these contracts to the existing IPC adapters.
Only the composition root supplies Tauri's `invoke`. `NativeMailProvider` distributes the
selected services and cache; feature modules never construct platform clients. Supplying
the optional `services` prop to `JmapWorkspace` replaces all migrated mail ports for a
fixture or an alternative implementation. The older `client` prop still replaces the
base JMAP client for existing fixtures.

The `jmap-native.ts` import path remains a compatibility facade. Data contracts now live
in `native-mail/contracts.ts`, and recipient parsing, folder choice, grouping and send
status formatting live in the pure `native-mail/model.ts`. New feature code imports those
modules directly, rather than importing the adapter facade.

## Several Gmail accounts

Two or more Gmail accounts are one mailbox. `native-mail/accounts/combined-accounts.ts` wraps
the injected services and answers for all of them under the account id `gmail:all`; with one
account it is not used. JMAP accounts stay separate mailboxes.

Every email, conversation, identity, reminder, queue and project conversation id that comes
out of the combined services ends in `~` and the account it belongs to (`combined-ids.ts`).
Calls going in are sent to that account, and an id without a connected account is refused
rather than guessed. The suffix never reaches the native side. `accountOf(id)` tells a feature
which account an email is in.

- Lists wait for every account, but only for four seconds after the first answers. A failed or
  late account keeps the rows it had, and is named in the list's `failed` or `missing`.
- Drafts, cleanup rules and subscriptions stay with one account, so those calls name a real one.
  A reply is written in the account that has the conversation. A new message can move its draft
  to another account by changing From.
- Senders are counted per account too. `native-mail/senders` adds them together itself, and
  clearing one out calls each account in turn.
- `combined-preferences.ts` carries sender rules, tracked topics and read newsletters over when
  the accounts change.

## Feature ownership

| Module                     | Owns                                                                                                            |
| -------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `native-mail/accounts`     | Connecting accounts, and combining several Gmail accounts into one mailbox                                      |
| `native-mail/compose`      | Compose state, recipient review, attachments, draft autosave and recovery, submission and schedule handoff      |
| `native-mail/reader`       | Reader presentation, thread expansion controls, lazy message bodies, attachment downloads and unsubscribe state |
| `native-mail/inbox`        | Inbox presentation, scoped selection transactions, mutation/activity lifecycles and row focus restoration       |
| `native-mail/answers`      | Reading sign-in codes, parcels and bills out of saved mail, and grouping the emails about one parcel            |
| `native-mail/navigation`   | The navigation reducer, sidebar preferences, account/folder/panel transitions and global mail shortcuts         |
| `native-mail/search`       | Search fields, filters, validation, submission and restoring focus/scroll after reading a result                |
| `native-mail/senders`      | Who fills the inbox, clearing a sender out in one go, and keeping their new mail out                            |
| `native-mail/scheduled`    | Queue presentation, polling, mutation serialization, Sent reconciliation and draft handoff                      |
| `native-mail/alerts`       | Which new mail may alert, telling each email once, and opening it from its alert                                |
| `native-mail/follow-ups`   | Reminder polling, reply checks and reminder mutation state                                                      |
| `native-mail/queries.ts`   | Cache-backed queries and optimistic projection; uncached resources use the shared resource hook                 |
| `native-mail/mutations.ts` | Provider writes and confirmed cache reconciliation shared by single and bulk actions                            |
| `native-mail/workspace`    | Wires feature controllers and composes Home, mail, settings and integration entry points                        |

The reader exposes a header slot so the workspace can compose sender rules and reminders
without making the reader own those workflows. Scheduled mail and follow-ups expose
controllers; they report outcomes through callbacks and leave navigation to the workspace.
Shared services and query helpers must not import a feature or the workspace.

## Alerts for new mail

`native-mail/alerts` decides from the inbox list which new mail may interrupt someone: replies in
conversations they wrote in, sign-in codes and failed payments. Newsletters and senders marked as not
important never do. Only mail received since the app started counts, and each email is told once.

While alerts are on, the inbox keeps refreshing with the window hidden. macOS would suspend a hidden
web view after a few minutes, so `tauri.conf.json` turns background throttling off. Nothing is checked
once inlark quits, and closing its window quits it.

`src/mail_alerts.rs` shows the alert through `src/notifications.rs`, which Jira alerts share, and waits
on a thread of its own for a click. With inlark in front, the status line names the email instead,
unless mail is already on screen.

## Navigation and selection lifecycles

Navigation stores one active auxiliary panel instead of independent booleans for every
screen. Its Home/mail landing is kept separately, so closing Contacts or Scheduled returns
to the correct base view. Account transitions clear account-specific folders, pages and
reader selections. `navigation-state.ts` is pure and tested independently of React.

Search owns its filters, validation, field focus and the list position to return to after
reading a result. Selection owns its anchor, keyboard range behavior and batch lock. A
batch receives a transaction tied to the original list scope; its eventual completion
cannot select or clear rows in a different account, folder or page. The inbox action
controller owns optimistic overlays and persistent activity reporting. Workspace navigation
is supplied as commands rather than access to the entire workspace state.

## Searching the other tabs

A search across all mail also looks in the notes, contacts, Raindrop, Zephyr and Jira. `renderer/src/elsewhere`
does that, and the workspace places its rows above the emails: the best match per tab, with the rest
on request. Searches of one folder, and those with Gmail's operators or filters, stay with mail.

Notes, contacts and the Zephyr library are searched on this device. Jira and
Raindrop are asked over the network, so the words of a mail search are sent there once typing pauses,
from the third letter. Raindrop also finds what is only close in meaning; those are left out here. A row is kept
free for an answer that comes later and stays free if there is none, so emails never move while
someone is about to click one. `find.ts` matches the beginnings of words, and ignores Zephyr keys
unless a whole one is typed, because a project's name would otherwise find all of its tests.

## Legacy client boundaries

The older client remains a separate composition path. Its extracted modules do not import
the native workspace or reach back into the app shell for dependencies.

| Module                                       | Responsibility                                                                                              |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `renderer/src/legacy-mail/compose-draft.ts`  | Builds reply/forward addressing, quoted alternatives, signatures and encryption requirements                |
| `renderer/src/legacy-mail/useMailCompose.ts` | Resolves an account and identity through injected ports, stages forwarded files, and owns the open draft    |
| `renderer/src/legacy-mail/*-commands.ts`     | Conversation, navigation and preference command groups with explicit action callbacks                       |
| `renderer/src/signature-format.ts`           | Signature serialization shared without loading the rich editor                                              |
| `main/auth-mail.ts`                          | Authentication-email arrival baselines, persistent reader corrections, copy ordering and eligibility checks |
| `main/mail-notifications.ts`                 | Desktop notification and unread badge adapter                                                               |
| `main/connection-records.ts`                 | Persisted connection contracts, migration, certificate verification and sending limits                      |
| `main/mail-mutation-service.ts`              | Per-account write ordering, complete-result snapshots, bounded batches and conflict-aware undo history      |
| `main/mail-submissions.ts`                   | Send attempts, undo windows, acceptance, Sent filing, restart reconciliation and recovery                   |
| `main/submission-transport.ts`               | Adapts provider sessions, server-draft checks, uploads and encryption to the send lifecycle                 |
| `main/submission-storage.ts`                 | Durable submission journals and prepared MIME files                                                         |
| `main/submission-state.ts`                   | Persisted attempt contracts, outcome formatting and draft error classification                              |
| `main/service.ts`                            | Wires these owners to account connections, protected draft persistence and desktop adapters                 |

Authentication-mail policy receives clipboard, notification, account eligibility and
protected-content access through ports. It never imports Electron or the main service.
Notification errors and clipboard failures therefore remain separate from connection state.

## Legacy write and send lifecycles

`MailMutationService` owns the per-account read/plan/write queue and undo records. Its
provider port exposes only metadata, state tokens and updates. An action on all matching
conversations snapshots every page before writing; an unavailable or incompletely indexed
account aborts the snapshot. Batches combine their undo records into one action, and undo
checks the fields left by the original write before reversing them. Server-draft deletion
uses the same account queue, so it cannot overtake a conversation write.

`MailSubmissionService` owns attempts and their timers without importing Electron, a
protocol implementation or the filesystem. It receives draft lifecycle operations, the
shared draft-busy registry, a submission transport and durable storage. Draft synchronization
and vault locking share that registry so held or in-flight sends remain immutable. Recovery
draft registration stays with protected draft storage, including its vault access checks.

The transport captures a provider session for preparation and previous-draft cleanup;
submission and delivery checks still use the account connection guard. The storage adapter
keeps the existing `submissions` records and `outgoing/*.eml` format. Existing accounts and
unfinished attempts require no migration.

Prepared MIME, the submission journal and draft status are durable before submission starts.
Acceptance is recorded before Sent filing or content cleanup. An interrupted submission
remains uncertain and is checked without resending. A Sent-copy retry only files the copy;
it never submits to recipients again. Closing during an undo window restores a not-sent
draft instead of releasing it during startup. Independent tests exercise these guarantees
with in-memory transport and storage ports as well as the existing provider integration tests.

## Native Gmail provider modules

`src-tauri/src/gmail.rs` is the public provider facade. Existing command handlers continue
using its API; the facade delegates to these provider-internal modules:

- `gmail/model.rs`: serialized message, folder, account and outcome contracts.
- `gmail/connection.rs`: credential/session generations, restore, sign-in and trusted TLS.
- `gmail/mailbox.rs`: folder identity, queries, bounded headers/body reading and classification.
- `gmail/submission.rs`: recipient/threading validation, MIME construction, SMTP outcomes and
  exact Sent reconciliation.
- `gmail/tests.rs`: provider fixtures and regression checks against those same module seams.

Existing action, conversation, attachment, unsubscribe, cleanup and credential-store modules
stay separate. Provider-internal helpers remain private outside Gmail; Tauri command logic
and device-profile storage do not belong in its transport modules.

## Reliability rules at the boundaries

Local disk analysis lives in the standalone `storage` feature. Its React provider receives
`StorageServices` at the desktop composition root; Settings and the radial map never send
raw IPC commands. Rust keeps one cancellable, bounded scan in memory and returns paginated
folders. Filesystem actions accept IDs from that scan, revalidate the entry and its ancestry,
and recycle through the operating system. The scanner never follows links or nested mounts.
Nothing is uploaded, and scanning begins only when the user chooses a location.

- The native cache keys include provider and account identity. Gmail persistence remains
  separate from the sample cache; JMAP stays session-only because its account IDs are
  scoped to a server. A new provider must define its cache and credential scope explicitly.
- Instant search reads a copy of each remembered Gmail account kept by `src-tauri/src/gmail/saved`:
  one SQLite file per account under `mail-search` in the app data folder, encrypted with
  SQLCipher, with its key in the system credential store. It holds senders, recipients,
  subjects, message text and attachment names, never the attachments themselves. A background
  thread keeps it in step with All Mail, newest first, resting between batches; it stops for
  the day after 600 MB of downloads and whenever less than 3 GB of disk is free. The copy is a
  convenience, never a source of truth: Gmail still answers searches the copy cannot, and until
  the copy is complete. Signing out or turning off Instant search in Settings deletes it.
  Lists that come from it are not written to the native cache a second time.
- An optimistic overlay is not confirmed server data. Single and bulk UI actions own
  their overlays and call `commitNativeMailChange` for provider writes and reconciliation.
  A rejected or unconfirmed write leaves the last confirmed cache intact.
- Draft persistence is serialized before submission. An ambiguous send remains locked
  against automatic resend. Moving a workflow into a feature must preserve that ordering.
- Queue polling and UI queue mutations share a lock. The Rust store remains responsible
  for claiming work and preventing duplicate SMTP submission across app instances.
- Extend provider-specific capabilities explicitly. Do not implement unsupported methods
  as successful no-ops or make UI components send raw IPC command names.

## Projects

`projects-v1` stores local links from a project to Gmail conversations. The native store
owns validation, limits, serialization and atomic replacement. Files written by earlier
versions can contain a `repositories` array; it is preserved unchanged and not shown.

## Notes

The Notes tab is independent of mail. `src-tauri/src/notes` owns the files, the search and the sync;
`renderer/src/notes` owns the editor. Every page is `notes/pages/<id>.md` in the app's data folder:
a short header (title, icon, parent, order) and Markdown. Pictures, videos and PDFs are in
`notes/files`, named by a hash of their contents, so a file is stored once and never changes. Links
between pages are ordinary Markdown links to the other page's file, so the folder stays readable in
other apps. `markdown.ts` turns Markdown into the editor's document and back. What the editor can't
show is kept as it was written.

`tables.ts` is the editing of tables, on top of prosemirror-tables. Markdown has one header row, one
line for each row and no merged cells, so the editor keeps every table that way, and a new line in a
cell is written as `<br>`. A table with a picture in it, or with more cells in a row than it has
columns, would lose something, so it stays as text in columns.

Links to contacts, Jira tickets, Zephyr tests and cycles, and emails are Markdown links too;
`links.ts` owns their addresses. A ticket keeps its address in Jira, and the others start with
`inlark:`. The addresses have to work on every computer the notes sync to: a contact also carries
its email address, because contacts have other ids elsewhere, and a Gmail link names the
conversation, because a message's id changes when it moves. `LinkMenu` is what `[[` offers. The
mail workspace passes `NotesOutside` to the notes, which finds emails and opens other tabs, so the
notes don't depend on mail.

`copy.ts` prepares a page for other apps such as Jira: HTML without any styles, and Markdown for apps
that only take text. Links that only open in inlark become plain text, and files stay behind. The
native side (`src/clipboard.rs`) puts both on the clipboard, because the web view on a Mac adds a
colour to every paragraph when it writes HTML there itself.

A save names the version it was based on. When the page changed on disk meanwhile, the text goes to
a copy instead of replacing it. `NoteSaver` keeps text that couldn't be saved and tries again.

Sync (`notes/sync.rs`) compares three things: the page here, the page in the bucket, and what both
were after the last sync. A page changed in both places is kept twice. Writes to the bucket are
conditional, so two computers can't replace each other's change; services without conditional writes
are asked for the current version just before. Files no page uses are removed after 30 days.
`notes/s3.rs` signs requests itself. The secret key is kept in the system credential store and is
never returned to the renderer.

## Raindrop

`src-tauri/src/raindrop` talks to Raindrop.io with the person's own test token, which is kept in the
system credential store and never returned to the renderer. `renderer/src/raindrop` owns the tab.
Nothing is kept on this computer; lists come from Raindrop 50 at a time.

- Raindrop's delete moves a bookmark to its trash, and the same request deletes it for good when it is
  there already. So `trash` and `remove` both look where the bookmark is first.
- Saving a link asks whether it is in Raindrop already. Raindrop looks up the title and picture after
  saving, so lists are read again a few seconds later.
- Changes show at once. When one fails, the list is read again and the message offers to try again.
- `link-actions.tsx` is how "Save to Raindrop" gets into the menu for links. The menus are outside of
  every feature, and emails in frames use the same ones.
- A bookmark in a note is an ordinary web link, so it also works in other apps.
- Pictures load straight from where Raindrop says they are, without a referrer and only over https.

## Jira

The Jira tab is independent of mail. `src-tauri/src/jira` owns every request: it accepts only
Jira Cloud hosts, builds all JQL, keeps the API token in the system credential store, and
turns Jira's rich text into small typed models. The token is never returned to the renderer.
`renderer/src/jira` has its own query client, so tickets are held in memory only and mail
caches are unaffected. Unsent comments are kept in local storage on the device.

How often tickets refresh is the person's choice, kept in local storage and applied to every live
query by `refreshOptions`. Nothing refreshes while the Jira tab is
closed, except the check for alerts.

`jira/alerts.rs` looks for news on watched tickets on its own thread, as often as tickets refresh and
never when that is up to the person. A check is one search, and one request for comments per ticket
that changed. What the person did themselves is left out. `jira-alerts.json` in the profile keeps the
choice, times and ticket keys, so nothing is told twice after a restart. `src/jira_alerts.rs` hands
news to `JiraAlerts` in the workspace, and to the system's notifications while the window isn't in
front. In development, macOS shows those under Terminal's name, because only an installed app has its
own.

Boards show their own columns, matched by status id, and only the running sprints when they have
any. Their tickets come from `/rest/software/1.0`, because the older Agile ticket endpoints stop
working on 30 January 2027. Earlier
and upcoming sprints are read separately in `jira/sprints.rs`, so the board doesn't wait for them.
An earlier sprint shows the status its tickets have today, not when it ended. Listing teams needs an organization id that only administrators can
look up, so `Client::teams` collects them from the Team field of recent tickets; a team without
any isn't listed. The open board or team and the starred ones are kept in local storage by name
and id.

A release is Jira's fix version. Each one belongs to a single project, so releases with exactly the
same name are treated as one: `fixVersion = "name"` finds its tickets in every project.
`Client::releases` collects the list from recently changed tickets, because Jira has no list across
projects, and typing a name also asks Jira for older ones.

Teams that name a release differently are joined by the person, never automatically. `releases.ts`
keeps these bundles in local storage by account and suggests likely ones; Jira is not changed. A
bundle is identified by its first release, so stars and links to any of its releases lead to it. If
Jira no longer knows one of the names, the others are still shown and the missing one is named.

A ticket's branches and pull requests come from `/rest/dev-status`, which Jira's own pages use but
Atlassian doesn't document, so it can change without notice. The summary names each code host by
the key the detail request needs; GitHub's isn't always `GitHub`. A refusal there is shown beside the ticket and
never treated as a lost sign-in. `useBranches` and `JiraBranches` only need a ticket's id.

Links and labels are changed one at a time, so edits made by others meanwhile are kept. When a
link is created, Jira's `inwardIssue` is the ticket that reads "blocks", which is the opposite of
what the name suggests; `Client::link` is the only place that maps the direction.

Pictures are fetched by Rust from Jira itself, without following redirects, and passed to the
renderer as bytes. Ticket text names a picture by a media id that Jira's API does not map to an
attachment, so a unique file name decides; otherwise the id is read from the redirect address
of each candidate's download. Pictures hosted on other sites stay links.

A comment whose result is unknown is reported as unconfirmed and never retried
automatically. Service-desk comments default to an internal note because plain comments
are visible to customers.

## Zephyr

The Zephyr tab builds on the Jira connection, which says who the person is and what ticket and
account ids stand for. `src-tauri/src/zephyr` owns every request. The key is kept in the system
credential store with the Jira site it belongs to, and is only sent to SmartBear's four regional
hosts; the one that knows the company's projects is found when the key is added.

Zephyr has no "assigned to me" filter and limits requests. Each chosen project is therefore read
once, then asked only for what changed (`updatedAfter`), and read in full again every hour because
changes don't mention deleted tests. Projects too large for that are read for a shorter period,
which the list says. After a "too many requests" answer nothing is sent until the pause is over.
Lists refresh every 10 minutes while the tab is open. The native client
holds everything in memory only.

`zephyr/saved.ts` keeps the last answers (lists, opened cycles, test cases and runs) in IndexedDB, as
mail does, so the tab opens with them and renews them in the background. They keep their age, so
nothing is asked again before it is due. They belong to one Jira site and account, and are deleted
when Zephyr is disconnected, its key is replaced, or Jira is signed out or changes account. Anything
older than 30 days is dropped. Raise its `version` when the shape of a kept answer changes.

"All tests" (`zephyr/library.rs`) reads test cases the same way, at most 20,000 for each project,
and says when there are more. How a test case last went comes from the runs that "My tests" already
reads, so it costs no further requests but only reaches back as far as those do. Folders, statuses
and priorities are read again after an hour, or when a test case is in a folder that isn't known.
Search and filters work on what is in memory and never ask Zephyr.

Zephyr replaces all steps of a test at once. `Client::set_steps` reads them first, checks that the
step is still the one the person saw, and sends the others back unchanged. Comments and results are
HTML in Zephyr and plain text here; text with formatting is shown but can't be changed, so nothing
is lost. A change whose result is unknown is reported as unconfirmed and never repeated. Unsaved
text stays in local storage.

A picture in a text becomes `[picture]`, with its address and name in `pictures` beside the text.
`zephyr/picture.rs` loads it. Whoever wrote the text chose the address, so the Zephyr key only goes
to file addresses of Zephyr's own API, Jira's sign-in only to files on the connected Jira site, and
Zephyr's file stores are asked without either. No other address is asked. According to a public
migration tool, pictures pasted into Zephyr need the browser session of someone signed in to Jira,
which no key replaces. The UI then shows the file name and opens the test in Jira. Pictures are not
kept on disk. Saving sends texts with pictures back as they were, and is refused when an address
looks like it expires, because Zephyr would be left with a picture that no longer opens.

`zephyr/write.rs` creates and changes test cases, cycles and runs. Nothing is sent again by itself:
when an answer is lost, the person is told to look before trying again. Zephyr clears every field an
update leaves out, so `Client::save_case` reads the test case, refuses when it is no longer the
version the person saw (`revision`), and sends the whole object back with only their changes. The
editor then carries what they typed over to the new version (`zephyr/forms.ts`), unless both changed
the steps. Steps are saved separately, so a test case can be saved while its steps are not; the
editor says so. A cycle is filled one test at a time, at most 100 at once, and what is left stays
chosen when something fails. Unsaved forms are kept on this computer until they are saved or
discarded.

"Recent runs" covers 14 days. It shows only the newest run of a test in each cycle, because that is
all Zephyr lists without reading every run ever made.

The addresses behind "Open in browser" are not documented by Zephyr; `zephyr::page` is the only
place that builds them.

## Enforced checks and remaining work

Run `pnpm test:architecture` for dependency checks. They also run in `pnpm test` and CI.
They reject application imports from shared packages, protocol dependencies on UI,
direct platform imports in native mail features, feature imports of the workspace,
shared infrastructure imports of features, and native mail runtime dependency cycles.
The checks also keep extracted legacy features independent of the app/service facades,
submission policy independent of filesystem and provider adapters, and the write/send owners
independent of Electron and protocol implementations.
Service tests exercise dependency injection and cache confirmation with fake ports; navigation
and draft-construction tests cover account scoping, return destinations and protected replies.

The native workspace now composes navigation, search, selection, inbox actions, sidebar,
reader and compose controllers rather than implementing their controls and lifecycles itself.
The older `App.tsx` still owns legacy bulk-action presentation and optimistic overlays;
`src/main/service.ts` still owns connection setup and protected draft persistence/sync.
Continue extracting a coherent owner with
explicit dependencies when changing those workflows; do not use the facade as the default
home for new feature behavior. Avoid passing an entire workspace state object into a child
or merely moving the same large function to a new filename. A provider addition belongs
behind a typed port and an explicit composition-root change, with tests for supported
capabilities and recovery behavior.

## Activity log

Settings has an Activity log: what inlark did, whether it worked, how long it took and why it failed.

- `event-log/invoke.ts` is the only file that imports `invoke` from Tauri. It times every command and
  reports it. Import `invoke` from there; `tests/event-log.test.ts` fails otherwise.
- `event-log/catalog.ts` names every command in `build.rs`, with its area. Mark a command `routine` when
  it runs by itself, so repeats share a line, and `quiet` when only its failures matter.
- `event_log.rs` keeps up to 5,000 events for 7 days in memory and in `activity-log/events.jsonl` in the
  app data folder. Work that no screen starts, such as retries and ticket alerts, is added there.
- Native code often replaces an error with a fixed message. Use `because(…)` or `note_cause` when doing
  that, so the log can also show the real cause.
- Never log email text, subjects, searches, addresses or keys. Only counts and ticket numbers are taken
  from commands, and `scrub` removes addresses, quotes, links, paths and codes from every reason. Accounts
  are kept as the first six characters of their id.

## Updates on a Mac

`pnpm update:mac` builds the committed code, signs it with the Developer ID certificate, and moves
it to `update/ready` in the app's data folder. The installed app looks there every minute and when
its window comes to the front, and shows "Restart to update" above Settings. The first time, the
script puts inlark in Applications instead. Nothing is downloaded or published, and the build runs
at low priority on two cores.

`src-tauri/src/app_update.rs` compares build numbers and installs only a build that meets the
running app's own signing requirement. The old build steps aside and is deleted once the new one
has started. That same signature is why Keychain keeps its approvals: without a certificate, macOS
treats every build as a different app and asks again.

Before restarting, `renderer/src/before-restart.ts` asks each screen that can hold unsaved work.
An open message is saved to Drafts, a message on its way is sent first, and a note is written to
disk. A contact or calendar event being edited stops the restart and says so. A new screen that
keeps unsaved work should use `useBeforeRestart`.

## Local tools and containers

`renderer/src/local-tools` owns tool status and installation feedback;
`renderer/src/docker` owns container browsing, lifecycle actions, and log viewing.
Both use typed service ports wired with native IPC in `main.tsx`. Settings composes
these features without owning their commands. Tool operations survive Settings
navigation through `LocalToolsProvider`.

Rust `local_tools.rs` discovers executables and selects their original installer.
`local_tool_commands.rs` accepts only the tool enum. `docker.rs` uses fixed CLI
arguments, full container IDs, and an explicit captured Docker context; its command
adapter accepts a lifecycle enum rather than arbitrary commands. `local_process.rs`
provides private temporary working directories, bounded output, sanitized process
environments, and deadlines. Read operations may run together; installations and
container mutations take an exclusive lock. Codex updates also take the command
bar lock so an active Codex run cannot have its executable replaced.
