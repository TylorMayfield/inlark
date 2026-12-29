# Tauri/Rust migration

The desktop app uses Tauri and Rust. React is rendered by the system WebView.
Neither Electron nor a Node sidecar is required by the installed desktop app.

## Run the native test workspace

Install Node and pnpm as specified by the repo, Rust, and the
[Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/).
On Debian and Ubuntu the native development libraries include
`libwebkit2gtk-4.1-dev` and `libxdo-dev`.

```sh
pnpm install --frozen-lockfile
pnpm dev       # native Tauri window
pnpm build     # native binary and workspace builds; no installer
pnpm bundle    # native installer for this platform
```

On macOS, Cargo signs the native executable before each development launch and Rust
watcher restart, using a local **Apple Development** certificate or,
if none is available, a **Developer ID Application** certificate. The signing identifier
stays `com.inlark.tauripreview`. This gives Keychain a stable app identity;
the default ad hoc signature changes with each rebuild, so **Always Allow**
cannot carry over to the next build.

Use `security find-identity -v -p codesigning` to list available certificates.
If several certificates are available, choose one explicitly and keep using it:

```sh
INLARK_DEV_SIGNING_IDENTITY='Apple Development: Your Name (CERTID)' pnpm dev
```

`APPLE_SIGNING_IDENTITY` is also respected when no development override is set.
If no suitable certificate is installed, the preview still runs with a warning;
install a code signing certificate through Xcode to retain Keychain approval
across rebuilds. This is configured in the repository's `.cargo/config.toml`,
so `pnpm dev`, direct `tauri dev`, raw `cargo run`, and already-running Tauri
watchers use the same runner. Test harnesses and unrelated executables run without
signing. A plain `cargo build` does not run or sign its output; launch the preview
with `pnpm dev` or `cargo run` to apply the development signature.
After switching from an ad hoc build, macOS may ask for **Always Allow** one last
time for the existing saved login. Credentials stay in Keychain; no access controls
are relaxed. Installer signing continues to use Tauri's separate signing setup.

Start with a disposable Gmail account. The Gmail path uses a
[Google app password](https://support.google.com/accounts/answer/185833), not your
regular Google password. Two-Step Verification must be on; some accounts don't
offer app passwords. OAuth is not available in this candidate.

For a generic JMAP account, select **Other JMAP provider** and enter the exact
HTTPS session URL plus its app password or API token. Both paths are intended
to show one connected session, browse and search folders, render mail as text
without loading remote images, and submit plain-text messages. A send with an
unconfirmed result is never silently retried.

Everyday Gmail changes (Trash, archive, read and star) recover temporary connection
and verification failures automatically. The UI stays pending while the native
provider reconnects, checks what completed, and retries at most twice with short
backoff. Recovery keeps the original conversation members and mailbox UID validity;
moves with a missing response are checked by stable Gmail message IDs in Trash or
All Mail before any remaining source messages are changed. Permission, account
and stale-identity errors stop recovery. A paused status appears only when the
operation cannot recover; sending does not use this retry path.

The native app ID is `com.inlark.tauripreview`, separate from the Electron
profile. Signing in does not import passwords, accounts, drafts, addresses,
or cache data. Gmail saves its login in the OS credential store by default,
scoped to this app profile, and restores it on startup without requiring the
network to be available. No credentials are stored in browser storage or profile
files. Turn off **Stay signed in on this device** for a session-only connection.
If the credential store is locked or unavailable, unlock it and retry, or use
a session-only login. **Disconnect** ends the session and deletes the saved Gmail
login; a deletion failure is reported so you can retry. JMAP remains session-only.
Real message data is not persisted in the sample cache.

Choose **Back to sample inbox** to use fixture data with no network or account.
Browser-only `pnpm --filter @inlark/desktop dev:tauri:renderer` shows the fixture
inbox, not a credential form. Do not enter live credentials in a browser fixture.

## Gmail inbox views

The Gmail Inbox starts in **Important first**. Conversations the user wrote in, people
they have emailed, starred mail, automated mail that needs action, and Gmail's own
Important mark (except on newsletters) come first, each with its reason. Other
personal mail follows, then **Updates** grouped by service and **Newsletters** grouped
by sender. Each group can be archived together and undone. **All mail** is the plain
chronological list. **Unread** opens the groups for new mail and folds messages marked
as read into **Seen**. A message appears in only one group. Unread, Follow-ups and Scheduled
are in the menu beside the view switch. Opening a message covers the list, and closing it
returns to the same row.

Important first sorts the latest 100 conversations and links to older mail. Automated
mail that needs action is recognized by common English subject wording, so it can be
wrong; right-click a message, or use the line above an open one, to correct its sender.
Those choices are saved on this device for each account and removed with it. People the
user has emailed come from up to 100 sent conversations in the last 180 days. Search
results and other folders are chronological. No Gmail flags, labels, or read state are
changed by sorting, and no metadata is sent to a classification service. Starred shows
existing Gmail stars; this build does not create pins.
Spark's [inbox views](https://sparkmailapp.com/help/manage-your-inbox/customize-your-inbox)
are design inspiration, not a service dependency.

## Gmail draft recovery

On macOS and Linux, Gmail Compose saves plain-text drafts on this device, any
number for each account. **Save and close** waits for the write; reopen the draft from
Drafts after signing in with the same address. Replying to an email again goes on with
the reply already saved for it, and Compose always starts a new message. Local drafts
are OS-private plaintext, not encrypted or synced to Gmail. Windows and JMAP do not persist these drafts yet.

Before SMTP submission, Rust writes a recovery marker. If the app stops or the
server does not confirm the outcome, a reopened draft is locked against resend.
Other drafts are unaffected. Check Gmail Sent before discarding it or writing it again. A definite
rejection unlocks the draft; confirmed submission clears the recovery copy.

**Send** saves the draft, closes the composer and waits five seconds before submitting. **Undo**
or Z brings the message back. Opening another composer sends the waiting message first. If
inlark is closed during the wait, the message is not sent; the next launch says so. Where
drafts aren't saved (Windows and JMAP), its text is lost.

## Gmail Cc, Bcc and Schedule Send

Use **Cc/Bcc** beside the To field to show both copy fields. The schedule
screen lists each group separately. Gmail's SMTP delivery includes Bcc recipients in the
envelope but does not put their addresses in the delivered message headers.
Keep at least one To address and use each address only once.

Choose **Schedule send** beside Send and confirm the local date and time.
**Scheduled** in the sidebar shows the queue and lets you cancel before
submission. On macOS and Linux, the queue is saved locally per Gmail account
(OS-private plaintext, not synced or encrypted). There is no sending while
the app is closed or disconnected. Once you reopen and connect the same account,
queued messages that are past due are submitted oldest first. Windows and JMAP
do not offer scheduled mail in this build.

If the app exits during an attempt, the message is marked unconfirmed on
reopen, not retried. **Check Gmail Sent** looks for the exact Message-ID in
Gmail's Sent folder. A match confirms the send. A missing match doesn't mean
the message failed. Scheduled submission never clears unrelated compose drafts.

## Gmail message actions and attachments

Select a Gmail message to reply, forward, or change its read state. Archive
removes the Inbox label; the message stays in All Mail. Replies honor Reply-To
and include reply headers if the original provides a valid Message-ID.
Forwards quote the text and let you explicitly include the original attachments.

The reader shows attachment names without fetching their contents. Choose
**Download**, then **Save file**. Downloads are limited to 8 MiB per file.
Compose supports up to eight files totaling 8 MiB. Attachments are held in
memory and are not kept in saved drafts. Schedule Send does not support file
attachments or threaded replies yet. No attached file is opened or executed
by inlark.

## Gmail follow-ups and one-click unsubscribe

Open a message and choose **Follow up**. Set a reminder in days, or choose
**If no reply** on a sent message. Due reminders move to the top of the inbox
with a local tag; they do not change Gmail labels. The **Follow-ups** view
also lists upcoming reminders. On macOS and Linux they persist privately per
account, without Gmail sync. When Inlark is connected, it can complete a
waiting reminder if a newer Inbox reply references the exact original ID and
comes from a recipient. Missing, automated, or ambiguous replies leave the
reminder visible. An archived message can be reopened through All Mail when
its identity is verified.

**Unsubscribe** appears for supported Gmail list mail with matching one-click
headers and Gmail-reported passing signature evidence. Clicking it sends
one HTTPS request without opening a browser. No request is sent by reading
the message. Website-only and email-only methods are not offered. A successful
HTTP response means the list accepted the request, not that a future message
can never arrive.

## Before relying on this build daily

- Verify real Gmail sign-in, read/search, send and Sent behavior in the native
  window using a test account. Offline fixtures are not live verification.
- OAuth, conversation threading in the inbox, advanced mail actions, unified inbox,
  OpenPGP, notifications, and migration from the old desktop are not yet available.
- CI builds test installers. A signed/notarized public release and the old
  Flatpak/Nix distribution and updater paths are not provided by this branch.
  The upstream project and old releases are unchanged.
