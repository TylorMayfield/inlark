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

## Feature ownership

| Module                     | Owns                                                                                                            |
| -------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `native-mail/compose`      | Compose state, recipient review, attachments, draft autosave and recovery, submission and schedule handoff      |
| `native-mail/reader`       | Reader presentation, thread expansion controls, lazy message bodies, attachment downloads and unsubscribe state |
| `native-mail/inbox`        | Inbox presentation, scoped selection transactions, mutation/activity lifecycles and row focus restoration       |
| `native-mail/navigation`   | The navigation reducer, sidebar preferences, account/folder/panel transitions and global mail shortcuts         |
| `native-mail/search`       | Search fields, filters, validation, submission and restoring focus/scroll after reading a result                |
| `native-mail/scheduled`    | Queue presentation, polling, mutation serialization, Sent reconciliation and draft handoff                      |
| `native-mail/follow-ups`   | Reminder polling, reply checks and reminder mutation state                                                      |
| `native-mail/queries.ts`   | Cache-backed queries and optimistic projection; uncached resources use the shared resource hook                 |
| `native-mail/mutations.ts` | Provider writes and confirmed cache reconciliation shared by single and bulk actions                            |
| `native-mail/workspace`    | Wires feature controllers and composes Home, mail, settings and integration entry points                        |

The reader exposes a header slot so the workspace can compose sender rules and reminders
without making the reader own those workflows. Scheduled mail and follow-ups expose
controllers; they report outcomes through callbacks and leave navigation to the workspace.
Shared services and query helpers must not import a feature or the workspace.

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
- An optimistic overlay is not confirmed server data. Single and bulk UI actions own
  their overlays and call `commitNativeMailChange` for provider writes and reconciliation.
  A rejected or unconfirmed write leaves the last confirmed cache intact.
- Draft persistence is serialized before submission. An ambiguous send remains locked
  against automatic resend. Moving a workflow into a feature must preserve that ordering.
- Queue polling and UI queue mutations share a lock. The Rust store remains responsible
  for claiming work and preventing duplicate SMTP submission across app instances.
- Extend provider-specific capabilities explicitly. Do not implement unsupported methods
  as successful no-ops or make UI components send raw IPC command names.

## Repositories and GitHub

Repository identity and metadata live in `packages/core/src/repository.ts`, without
mail or runtime dependencies. GitHub is the first explicit provider. Repository IDs
are strings so large provider IDs retain their precision; project links deduplicate
by provider and ID, including after a rename or transfer.

`renderer/src/repositories` owns the settings card, repository picker and project
cards and local workbench. Its `RepositoryServices` port exposes connection status,
token connection, disconnect, paged metadata, local Git operations and pull requests.
`JmapWorkspace` supplies
the native adapter through `RepositoryProvider`. Tests and previews can inject a
replacement port. Repository features do not import mail internals or native IPC.
Mail projects compose these features without making GitHub a mail provider.

The Rust library separates `repositories.rs` (validated metadata), `github/api.rs`
(bounded HTTP), `github/credentials.rs` (profile-scoped OS credentials) and
`github/mod.rs` (connection lifecycle). `github_commands.rs` is only the IPC adapter.
The API accepts validated owner/name references, uses a fixed GitHub origin, rejects
redirects, bounds response sizes and timeouts, and returns safe errors rather than
provider response bodies. Pagination returns the next page number without following
provider-supplied URLs. Public metadata lookup runs anonymously first; private lookup
and anonymous rate limits can retry with the saved token. Link payloads contain only
`provider`, `owner` and `name`, even when selected from a full metadata response.

One GitHub connection is supported per app profile, independently of Gmail/JMAP.
Token entry uses a fine-grained personal access token and verifies the account and
repository access before saving. Tokens never appear in command results, project
files or browser storage. There is no hosted authentication service or telemetry.
Linking and browsing require
[Metadata: read-only](https://docs.github.com/en/rest/repos/repos#list-repositories-for-the-authenticated-user).
Private cloning/pulling also requires Contents read, pushing requires Contents write,
and pull request creation requires Pull requests write. Permissions are selected for
the user's chosen repositories rather than requested globally.
OAuth and additional accounts can replace/extend the connection port later.

`projects-v1` adds a defaulted `repositories` array so existing conversation-only
files remain readable. A native link command resolves metadata before saving, then
rechecks the connected Gmail account. Project persistence owns validation, limits,
serialization and atomic replacement. Linking/unlinking changes local metadata only;
disconnecting GitHub leaves existing project links available offline.

`repository_worktree` owns local checkout persistence, libgit2 operations, staging
locks and fixed-origin network transport. `repository_commands.rs` adapts it to IPC
using blocking workers. Checkouts are recorded per profile in
`repository-worktrees-v1.json`, independently of project links. Attach verifies the
checkout root, Git directory and matching GitHub origin. A moved checkout can be
reconnected from the workbench. Clone uses a private sibling directory and exclusive
rename so it never replaces a pre-existing destination.

Status includes HEAD, branch, index and working-file versions. Renderer polls local
changes without clearing the last confirmed view. Diffs have bounded previews and
literal paths; stage/unstage respect each side of a rename and use the standard Git
index lock plus atomic replacement. Commit locks HEAD and its branch and verifies
the reviewed HEAD, branch and index. Pull and branch switching protect ignored files
as well as visible changes. Pull only fast-forwards a clean checkout. Push sends the
reviewed commit to its reviewed working branch without force or default-branch writes.

Git transport uses libgit2 HTTPS against the linked GitHub repository, with bounded
network waits and no redirects, shell commands, credential helpers or repository hooks.
Credentials are passed only to a matching native authentication callback. Custom
filter/LFS files must be staged externally; signing, conflict resolution, rebase and
submodule updates remain in external Git tools. PR creation verifies the remote head,
checks for an existing PR, and performs one explicit POST. An ambiguous response is
reconciled through GET requests; uncertainty exposes a read-only status check rather
than repeating creation.

Run `vitest run tests/repositories.test.ts tests/repository-worktree.test.ts tests/architecture.test.ts` for shared
contracts and dependency checks, and `cargo test --locked --manifest-path
apps/desktop/src-tauri/Cargo.toml` for GitHub HTTP/credential lifecycle and project
migration tests. Local Git tests use disposable bare remotes and real file/index
operations. HTTP fixtures never use real credentials or GitHub mutations.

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
