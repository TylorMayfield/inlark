# Tauri/Rust migration

The Tauri app is a separate **preview with sample mail only**. Its Rust process owns
the native window, an isolated profile, and two narrow IPC commands: versioned
runtime information and a persistent theme preference. Everything in the mailbox
is generated locally. Sending in the preview only exercises fixture behavior.
Use the unchanged Electron entry point for real accounts.

## Run

Install the repository's Node/pnpm versions and [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/)
(including Rust). On current Debian/Ubuntu the native development packages include
`libwebkit2gtk-4.1-dev` and `libxdo-dev`; see the platform-specific list.

```sh
pnpm install --frozen-lockfile
pnpm dev:tauri
# Build a native binary, without an installer or a release upload:
pnpm build:tauri
```

To check just the fixture renderer without Rust, use
`pnpm --filter @inlark/desktop dev:tauri:renderer` and open
`http://127.0.0.1:1420`. Browser-only preview does not persist theme through Rust.

The native app ID is `com.inlark.tauripreview`, distinct from Electron. It does
not locate, read, or reuse an Electron account store, vault, SQLite database,
or browser cache. Its preview theme is kept in a tiny versioned file in the
Tauri app-data directory. Both command permissions are restricted to the main
window. No shell, filesystem, HTTP, global API, or remote WebView capability is
exposed. Navigation is confined to app assets or the exact loopback dev origin;
new windows are denied. Do not enter real credentials.

## Remaining native backend work

Keep the existing React renderer and TypeScript UI contracts. The Electron
runtime remains the behavioral reference through the cutover. The Rust JMAP module encodes and decodes a read-only `Mailbox/get`
operation with fixture tests; it is deliberately not connected to HTTP, credentials,
or the WebView. Migrate feature by
feature rather than installing Node as a sidecar or implementing a generic invoke
tunnel.

| Feature               | Current desktop implementation                                                          | Rust cutover gate                                                                                                                                                                                              |
| --------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity and settings | `main/app-identity.ts`, `main/storage.ts`, `DesktopMailAPI.bootstrap`                   | Define versioned serialization, schema validation and lifecycle. Keep new account storage isolated until explicit import is supported.                                                                         |
| Secrets               | Electron `safeStorage`, account/microsoft refresh tokens and local crypto state         | Use OS-backed storage on macOS/Windows/Linux. Fail closed when a supported vault is unavailable, or offer a genuinely session-only mode. Never place tokens in preferences, WebView storage, logs or events.   |
| Read-only mail        | `MailService`, `packages/jmap`, `packages/imap`, `main/imap-index`                      | Start with a single test account in a dedicated profile; verify TLS and authentication, JMAP/IMAP listing, mailbox/thread reads, offline SQLite index and cancellation against the existing Stalwart fixtures. |
| Compose/sending       | MIME and OpenPGP workers, draft stores, retry/journal logic, SMTP/JMAP/Graph transports | Before real sends, prove durable drafts, idempotency, undo timers, retry and ambiguity handling, Sent filing and failure recovery. Require explicit save/send and preserve keys.                               |
| OS integrations       | Dialogs, attachment staging, tray/startup, external links, notifications and updates    | Scope individual native permissions, preserve safe MIME/attachment handling, and test Linux, macOS and Windows before switching the default/releasing installers.                                              |

The existing Electron endpoint continues to authenticate the calling frame and
uses the shared schema dispatch function. Future Tauri endpoints should similarly
map explicit commands to typed request and response schemas, not accept arbitrary
paths or strings as backend method names.
