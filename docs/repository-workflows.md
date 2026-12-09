# Repository workflows

Code is the single workspace for repositories, QA, and app revenue. Its landing page has Overview, QA, and Revenue views; QA and Revenue do not add global sidebar destinations. Overview shows a QA digest, cached RevenueCat totals, and linked repositories. A repository’s QA shortcut opens the shared hub with that app selected. Changes, Dependencies, and Codex tasks retain the same repository identity. Fetch, Pull, and Push form one toolbar group; local refresh and folder options are secondary controls.

Code views share a bounded cache, so reopening a repository renders saved data while stale data refreshes. Concurrent reads of the same resource share one native request. After mail starts, idle preloading warms up to eight linked apps, prioritizing the last repository and loading at most two apps concurrently across navigation changes. Hovering or focusing a repository preloads its checkout status, tasks, and saved dependency report. Preloading never runs checks, discovers devices, or loads media. The Code overview uses QA summaries without Maestro device discovery; detailed QA can show the summary before device discovery completes.

Checkout status, tasks, and check history have short freshness windows (four, one, and two seconds). Environment and Maestro discovery are reused for a minute; workflow and screenshot directories for thirty seconds. Idle task lists poll every ten seconds, while running tasks retain one-second updates. Explicit refreshes and repository mutations invalidate affected data. Environment, workflow, screenshot-directory, and dependency metadata can survive an app restart for up to a day and always revalidate; task conversations, checkout state, devices, and media stay out of this disk cache. The cache retains at most 128 entries and limits saved metadata to 8 MB.

Push publishes the reviewed commit on the current branch, including the default branch, while preserving staged, unstaged, and untracked changes. GitHub enforces branch protection and write permissions; inlark never force-pushes. Active Git operations and running repository tasks must finish first. Pull and branch switching still require a clean working tree.

## QA workspace

**QA** contains five visible destinations: Overview, Findings, Screens, Workflows, and Runs. All apps are shown together; an app selector narrows the evidence without entering another repository page. Findings and run reports open beside the list, with an explicit close action and Escape returning focus to the original row. Screenshot and video evidence loads in the issue panel. New run starts a scanner, Maestro session, or Codex workflow; Review results prepares a bounded digest for the selected app.

Doctor reports open directly with their own run history, findings, output, and coverage. Starting a scan or opening a specific result selects that exact run, even if an older history entry was previously selected. Container command success is distinct from failed structured diagnostics. Missing, partial, blocked, and incomplete evidence stays explicit. Results on the overview are scoped to the selected branch; detailed reports mark different revisions. Working-tree edits after a scan still require revalidation.

Generated QA tasks show a short brief with expandable instructions. **Start task** saves and starts the task; **Save for later** saves it without executing. Long initial instructions are collapsed in the conversation. Execution retains the existing repository lease, branch checks, opt-in, and task sandbox. A native simulator or the independent agents required by a security audit may be unavailable in that runner; such work must report its blocker rather than manufacture a result.

Cloudflare's [security-audit skill](https://github.com/cloudflare/security-audit-skill) is the security workflow. Tasks use a scoped audit, actual validators, and independent verification. They retain `confirmed`, `needs_validation`, and `rejected` verdicts; only confirmed security findings have severity. Raw audit output goes into an ignored `.inlark/security/` directory. A completed task does not by itself establish a complete audit.

Device tests and security tasks publish concise, local QA evidence in `.inlark/qa/manifest.json` (version 1), after ignoring `.inlark/qa/` in Git:

```json
{
  "version": 1,
  "reports": [
    {
      "id": "unique-run-id",
      "provider": "maestro",
      "title": "Android smoke session",
      "status": "blocked",
      "summary": "Device runtime unavailable; no tests executed.",
      "branch": "main",
      "sourceCommit": null,
      "updatedAt": "2026-12-07T12:00:00Z",
      "runtime": "Android emulator unavailable",
      "checks": null,
      "findings": []
    }
  ]
}
```

This is a schema example, not a recorded run. `provider` is `maestro` or `cloudflare-security`; `status` is `completed`, `blocked`, or `incomplete`. Measured device checks may use `checks: {"passed": 4, "failed": 1, "skipped": 0}`. Findings include `id`, `title`, `detail`, `verdict`, and nullable `severity`. Maestro uses `observed`; security uses the skill's verdicts. Unresolved/rejected security findings must have `severity: null`. Native validation limits the manifest to 2 MB, 100 reports, and 200 findings per report, rejects unsafe file paths and symbolic links, and surfaces malformed reports without disabling container checks. Normalized reports remain supported for Codex-produced evidence. The local Maestro runner also imports JUnit directly. Neither path bypasses the security skill's validators. Findings can include optional evidence arrays with kind (image/video), a local file, and a short caption. Up to eight screenshots (8 MB each) or finalized recordings (32 MB each) can be linked from .inlark/qa/media/, .inlark/flows/, or .inlark/screens/. Media is requested by repository/report/finding identity, format-checked, and never loaded from an arbitrary renderer-supplied path.

Dependency checks are saved atomically per repository in the native app profile. Reopening Dependencies restores the last successful report without requesting npm again. The saved check date stays visible; Check again refreshes the report. Search, filtering, and eligible package selections are remembered separately for each repository. A failed refresh keeps the previous report.

## Commit messages

The commit dialog offers **Generate with Codex** alongside the message field. It sends a bounded excerpt of the staged diff through the installed, signed-in Codex CLI, using the Codex opt-in in Settings. Unstaged and untracked content is excluded. Generation runs without repository tools or write access; the message remains editable and committing requires the Commit button. Failures preserve the existing draft. The native adapter checks the branch, HEAD, and staging snapshot before and after generation, rejecting results if the reviewed changes moved.

## Task conversations

Tasks run in the assistant chosen in Settings → Integrations. Codex uses the Codex CLI. Claude uses the Claude Code CLI (`claude`) installed on this computer and its own sign-in; on macOS and Linux it runs in Claude Code's sandbox with file edits auto-approved, and on Windows only a short list of read-only and test commands is pre-approved. Commits, pushes and pull requests are always denied. A session belongs to one assistant: after switching, a follow-up continues from the saved conversation instead of resuming.

Tasks use a searchable list beside a persistent conversation. Create a task, then explicitly run it. Follow-ups resume the same Codex session; older tasks without a session continue using their saved conversation. Messages sent while Codex is working are saved immediately and queued for its next turn. They do not interrupt the current turn. A failed turn retains queued replies for an explicit retry.

The timeline shows Codex replies and public tool activity as it arrives: commands with expandable output, file changes, and supported tool calls. Private reasoning is excluded. Activity retains the latest 80 tool entries per task; each tool output is bounded to 6,000 characters and marked when truncated. Conversations are limited to 100 user messages. The native store retains the existing 500-task and 8 MB limits without silently deleting conversations.

Tasks and follow-ups can run with uncommitted changes. Both require the original folder and branch, no active Git operation, and no competing repository mutations. Codex is instructed to preserve existing work and build on it where relevant. Execution uses the workspace-write sandbox, disabled hooks/plugins/apps, an isolated environment, and a repository execution lease. Each turn has a 15-minute timeout and a bounded event stream. Changes stay on disk for review.

Task history, session identity, replies, and activity are saved atomically in the native profile. Selected tasks and unfinished reply drafts are remembered separately per repository and task. Interrupted runs show a recovery message and stopped activity. The composer supports Command/Ctrl+Enter, and the conversation follows new activity only while the user is near the bottom.

## Tests and diagnostics

Android devices use the locally installed SDK for discovery and hardware-accelerated emulation. An explicit `ANDROID_HOME` (or legacy `ANDROID_SDK_ROOT`) takes precedence. Otherwise, inlark detects standard Android Studio and package-manager installations. Android builds and Maestro execute in a headless Linux Docker container; Node, JDK 17/21, SDK build tools, and a pinned Maestro CLI are provided by the reusable toolchain image. Installing Maestro or a build JDK on the host is no longer required for Android runs. iOS uses the installed native Maestro CLI and Xcode.

The **Run check** runner executes checks in a Docker container, using a private snapshot of the current working files. There are no host bind mounts, forwarded application credentials, published ports, privileged containers, or Docker socket mounts. Only local Unix-socket and Windows named-pipe Docker contexts are supported. Files ignored by Git, local dependency folders, environment files, credential configuration files, and prior test outputs are excluded. Symbolic links are omitted. A snapshot is limited to 256 MB, 20,000 files, and 32 MB per file.

Codex setup, screen discovery, user-flow discovery, and exploratory testing prefer **Maestro for iOS and Android**, including React Native and Expo native builds. They reuse or create `.maestro/` YAML flows with deterministic fixtures and assertions against an actual installed test build. Playwright handles browser-specific journeys; a browser pass does not establish native behavior. Unit tests keep their existing runner. Native desktop apps require appropriate desktop automation rather than assuming Maestro can control their windows.

**Run Maestro** discovers runnable `.maestro/` YAML, connected Android devices, booted iOS simulators, and headless Android targets from installed system images. Select 1–100 tests and a target. Headless targets are offered first for Android. **Set up test device** selects an installed API level; it starts when the run needs it. Each managed Android emulator uses temporary private AVD state, hardware CPU acceleration, software rendering, and `-no-window`. Completion, failure, or cancellation stops its process tree and removes its private state. Existing connected devices remain selectable and are never stopped or reset by the runner.

Android runs use a private snapshot of current versioned and ordinary unignored source, including uncommitted changes. A repository-scoped Docker volume retains Linux dependencies, registry downloads, and incremental Gradle outputs. Source deletions propagate between runs, source/configuration changes regenerate runner-owned Expo native files, and dependency patches/install-hook inputs invalidate dependency reuse. Host `node_modules`, native SDK paths, credentials, old outputs, and generated evidence are excluded. The checkout is never mounted or modified by Android build commands. Toolchain images are shared and content-versioned, and the Docker manager can remove unused images and cache volumes.

The container connects to the local ADB server through a reverse relay, and runner commands explicitly target the selected device. Docker publishes a random **loopback-only** relay port; the host ADB server remains bound to localhost. No host network, debug-key copy, display socket, privileged mode, or Docker socket mount is used. An explicitly configured ADB server must also use loopback. Android toolchain containers use Linux amd64 for Google's SDK tools, two CPUs, a 4 GB memory limit, and 1,024 processes. Docker must have enough disk and memory for the app's build; image-preparation errors retain their actual output.

Runs keep streamed output, cancellation, the repository execution lease, and persistent history. The first Android run prepares a reusable image, then builds, installs, and tests. The build preparation budget is 30 minutes, followed by the selected 30–1,800 second test limit. Android containers are removed after each run, including failures and cancellation. Startup recovery removes interrupted, labeled containers in the saved local Docker context. iOS sessions retain native installed-app checks. Incomplete selections, skipped cases, missing JUnit, cancellations, and older revisions never become full passing evidence.

Workflows list actual documented user journeys beside their Maestro coverage. Discover flows inspects routes, navigation, existing tests, and app configuration; it documents journeys and creates meaningful missing native tests with deterministic fixtures, assertions, reset instructions, and visual capture where supported. A version 1 flow can include `"maestro": {"files": [".maestro/onboarding.yaml"]}` (up to 20 linked YAML files); omission/null keeps older catalogs compatible. Runnable scripts without a documented journey remain visible as unlinked tests. Create test prepares a Codex task for a journey with missing coverage. A passing subset does not verify the entire mapped flow. Run again preserves the prior file selection and device and refuses to silently switch to another device.

Android runs automatically prepare the latest app from the linked checkout, including uncommitted changes, install it on the selected device, and then run the chosen Maestro flows. There is one Run action and no APK picker. The result shows Build → Install → Test progress, with streamed output and cancellation throughout. Build preparation has a separate 30-minute budget, followed by the selected test time limit. Missing or failed builds never fall back to an older APK or fabricate failed test cases.

Expo projects use locked dependencies and their own CLI inside the container. Runner-generated Android sources are regenerated when the snapshot changes, with build caches moved out and restored. Checked-in native projects remain intact. The build selects container JDK 17, or JDK 21 when Gradle daemon criteria require it; unsupported criteria fail explicitly. React Native/Expo release APKs include JavaScript for standalone execution, while native Android projects use a locally signed debug build. Gradle targets the selected device's ABI and its output metadata identifies the exact new APK and application ID. Failed builds never install an older APK. Installation preserves app data (`adb install -r`) and verifies static test app IDs afterward. The run retains an APK/source SHA-256 receipt.

iOS sessions retain installed-app checks and require a simulator build installed through Xcode. Variable or unsupported app IDs are explicitly unchecked until Maestro resolves them.

Maestro JUnit cases are bound to selected YAML by unambiguous flow names (or the single selected file). Missing or ambiguous cases remain partial even if the CLI exits zero. Android exports fixed report/receipt files and up to eight current-run screenshots or finalized videos (64 MB total) before reading a bounded tar stream. Archive paths are never extracted; only regular files are saved under fresh, flat names. Evidence retains the PNG/JPEG/WebP and MP4/WebM format and size checks. Individual exploratory findings and normalized QA findings can link their own captures. Native artifacts are profile-owned and removed when their history entries expire.

Native capture flows use Maestro's `takeScreenshot` and `startRecording`/`stopRecording`, then copy the actual finalized artifacts to the inlark manifest paths. Outputs are located using the installed CLI version's artifact layout. The separate recording command must use `maestro record --local`; testing tasks do not upload artifacts or use Maestro Cloud. See the official [recording commands](https://docs.maestro.dev/reference/commands-available/startrecording) and [reports and artifacts](https://docs.maestro.dev/maestro-flows/workspace-management/test-reports-and-artifacts) documentation.

Use **Set up with Codex** to prepare a project-specific `.inlark/Dockerfile.tests`. Codex gets the repository's existing task workflow and leaves changes on disk for review. The Dockerfile must place the project and dependencies at `/workspace` and provide `/bin/sh`. Choose an image with matching browser versions for Playwright; a basic Node image does not include browsers or their system dependencies. **Use Node starter** creates a starting Dockerfile without overwriting an existing one.

Test settings choose the Dockerfile, timeout, network access during execution, working directory, commands, and report paths. Docker image builds may access package registries even when runtime networking is disabled. Build and execution each use the selected timeout. The container is bounded to two CPUs, 2 GB RAM, and 512 processes. Stop run cancels the process and removes its managed container. Startup recovery attempts cleanup of interrupted containers only after verifying their inlark label and local Docker context.

Supported checks include detected Vitest and Jest suites, Playwright E2E tests, React Doctor, Expo Doctor, lint, type checks, and user-defined commands. Diagnostic commands disable telemetry where the tool provides the option. Custom commands execute inside the container; they are never evaluated by a host shell.

Commands are non-interactive. Set a supported JSON output path to inspect individual test results:

| Runner        | Report                                                          |
| ------------- | --------------------------------------------------------------- |
| Vitest / Jest | JSON with `testResults[].assertionResults[]`                    |
| Playwright    | JSON with `suites[].specs[].tests[]`                            |
| React Doctor  | JSON diagnostics; console output is also retained               |
| Other tools   | Exit code and console output; custom JSON adapters can be added |

Configured report files are removed inside each fresh container before its command starts. Docker reports are read from a bounded tar stream in memory; container paths are never extracted onto the host. An old report from the checkout or Docker image cannot appear as a new result. Missing or unsupported reports remain missing.

## Coverage

Unit and E2E code coverage use separate Istanbul `coverage-summary.json` reports. Set each check's coverage path relative to its working directory. Defaults enable JSON-summary coverage for Jest and for Vitest when a matching installed coverage provider is detected. Codex setup can install and configure missing coverage tooling. Playwright E2E coverage requires application instrumentation; a passing E2E suite alone does not establish code coverage.

Feature coverage uses explicit mappings in `.inlark/features.json`:

```json
{
  "version": 1,
  "features": [
    {
      "id": "draft-recovery",
      "name": "Draft recovery",
      "unit": ["draft-storage.test.ts"],
      "e2e": ["draft-recovery.spec.ts"],
      "screens": ["draft-editor-desktop-dark"]
    }
  ]
}
```

Patterns match recorded test file, suite, or title, with `*` wildcards. Evidence uses the latest completed unit and E2E runs on the selected branch, with their source commits and timestamps displayed. Unmapped features and unmatched tests remain unknown. Large reports retain a partial-results marker; incomplete evidence cannot produce a complete green feature result.

## Screen map

**Screens** is built natively by reading source; no repository code runs and no AI is involved. It supports Expo Router and React Navigation apps (including those in monorepo packages). Other apps are listed as not mapped. Tracked and unignored source files are parsed (up to 4,000 files, 48 MB, and 300 screens), and the result is reused until a file changes.

Each screen shows its route, source file, links in and out, controls, referencing Maestro flows, and these gaps:

- **No test**: no flow opens the route or uses a testID unique to that screen. A reference does not mean the flow passed.
- **No link found**: no literal navigation leads there. Deep links, notifications, and computed routes can still open it.
- **Missing IDs**: a control has no testID, accessibility label, or visible text. Files in a `ui` folder are treated as a design system and their internal controls are not listed.

Gaps stay on Screens. The one code problem reported in Findings is literal navigation to a screen that does not exist. It is withheld when any route could be unknown: unparsable or skipped files, or screen names computed at runtime. Computed navigation targets are counted, not guessed. Controls whose label or handler suggests deleting, paying, sending, or signing out are marked, and generated exploration tasks are told to leave them alone. This is a heuristic and an instruction, not an enforced restriction.

**Explore this screen** and **Create test** prepare ordinary Codex tasks.

## Probe runs

**Explore app** is one action. inlark generates Maestro flows from the screen map and runs them with the Android runner, for the app at the repository root. It chooses the throwaway device, the time limit and how to get past first-run screens; there is nothing to configure. The steps can be inspected before starting, and the flows are written only into the private build snapshot, never into the checkout.

Each probe starts from a fresh install, reaches one screen, takes a screenshot, types long non-Latin text into inputs that have a testID, rotates, and goes back. A launch-and-relaunch probe always runs. First-run screens are dismissed by tapping skip-style buttons found in the code (Skip, Continue, Not now…) until the starting screen shows. A screen is reached by an Expo deep link, or by tapping controls whose navigation is written literally and that have a testID or visible text. A `<name>-screen` testID, where present, confirms arrival. Screens without such a path are listed as not reachable. At most 20 probes run.

Safety: only a throwaway headless Android device is used, always offline (verified, otherwise nothing is probed); controls flagged as destructive are never part of a path. The flagging is a heuristic on labels and handlers, so the offline device and its disposal are the real protection. The build needs a computer that can run the Android container; on Apple Silicon a first build is slow because the container is x86.

Only an entry in Android's crash log for the app is a finding, with the crash excerpt and the probe's steps. A probe that cannot finish is **inconclusive** and is not reported as a defect; a probe that finishes shows only that those steps did not crash.

## Screen discovery and captures

**Capture with Codex** prepares a repository task to discover real routes and important states, create a repeatable capture workflow, and capture actual rendered screens using safe fixture data. It requests Docker and Playwright where available, and requires honest reporting when the runtime cannot capture a screen. The task follows the same explicit create/run/review flow as other Codex tasks.

Images are stored in the repository under `.inlark/screens/`, together with this manifest:

```json
{
  "version": 1,
  "screens": [
    {
      "id": "draft-editor-desktop-dark",
      "title": "Draft editor",
      "route": "/drafts/example",
      "file": ".inlark/screens/draft-editor-dark.png",
      "width": 1440,
      "height": 900,
      "theme": "dark",
      "deviceType": "desktop",
      "capturedAt": "2026-12-06T00:00:00Z",
      "features": ["draft-recovery"]
    }
  ]
}
```

The manifest above is a schema example, not a claim that this capture exists. A real manifest includes only actual images and capture metadata. inlark displays PNG, JPEG, and WebP files up to 8 MB, validates paths against the checkout, and does not load arbitrary image URLs or SVG content. The gallery supports search, device, orientation, and theme filtering, and full-image inspection. `deviceType` is optional for existing version 1 manifests and accepts `desktop`, `phone`, `ipad`, or `tablet`. New capture workflows record it explicitly; older captures display “Unspecified device” rather than guessing from pixel dimensions. Orientation (portrait, landscape, or square) comes from the captured image dimensions. Orientation choices reflect the captures available for the selected device. Filters are remembered per repository.

Capture tasks inspect the app's device and orientation configuration before capturing. Phone and iPad captures remain distinct, and rotation is captured only when supported for that device. Native apps require an appropriate simulator or device runtime; browser captures must not be presented as native screenshots. Tasks document supported devices and orientations plus any unavailable runtimes, and use distinct IDs and files for every variant. Capture files remain available for ordinary Git review and version control.

## Persistence

Native check configuration, commands, run metadata, results, coverage, and bounded logs survive app restarts in the app profile. History retains up to 40 recent runs across repositories within a 12 MB budget, pruning older completed runs when needed. Individual detailed reports have a 2 MB budget and are explicitly marked partial when shortened. An app interruption marks unfinished runs interrupted instead of claiming success.

Repository captures and feature mappings live in the checkout. Repository-scoped browser preferences remember the open workspace, selected check and run, result filters, coverage level, gallery filters and selection, and unfinished settings and Codex-task drafts. Reopening the workspace restores those preferences while revalidating native data. A new run adds history and preserves older results.

## Validation boundaries

Pure and native tests cover snapshot exclusions, command/report isolation, report parsing, history persistence and pruning, partial evidence, screen path validation, preference restoration, feature matching, and IPC identity. A live Docker daemon is needed to verify image builds and container execution on a real project. Native packaging and each project's test tooling still require platform-specific checks.
