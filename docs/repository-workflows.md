# Repository workflows

Code is the single workspace for repositories, QA, and app revenue. Its landing page has Overview, QA, and Revenue views; QA and Revenue do not add global sidebar destinations. Overview shows a QA digest, cached RevenueCat totals, and linked repositories. A repository’s QA shortcut opens the shared hub with that app selected. Changes, Dependencies, and Codex tasks retain the same repository identity. Fetch, Pull, and Push form one toolbar group; local refresh and folder options are secondary controls.

Push publishes the reviewed commit on the current branch, including the default branch, while preserving staged, unstaged, and untracked changes. GitHub enforces branch protection and write permissions; inlark never force-pushes. Active Git operations and running repository tasks must finish first. Pull and branch switching still require a clean working tree.

## QA workspace

**QA** contains four visible destinations: Overview, Findings, Workflows, and Runs. All apps are shown together; an app selector narrows the evidence without entering another repository page. Findings and run reports open beside the list, with an explicit close action and Escape returning focus to the original row. Screenshot and video evidence loads in the issue panel. New run starts a scanner, Maestro session, or Codex workflow; Review results prepares a bounded digest for the selected app.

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

## Codex task conversations

Tasks use a searchable list beside a persistent conversation. Create a task, then explicitly run it. Follow-ups resume the same Codex session; older tasks without a session continue using their saved conversation. Messages sent while Codex is working are saved immediately and queued for its next turn. They do not interrupt the current turn. A failed turn retains queued replies for an explicit retry.

The timeline shows Codex replies and public tool activity as it arrives: commands with expandable output, file changes, and supported tool calls. Private reasoning is excluded. Activity retains the latest 80 tool entries per task; each tool output is bounded to 6,000 characters and marked when truncated. Conversations are limited to 100 user messages. The native store retains the existing 500-task and 8 MB limits without silently deleting conversations.

Tasks and follow-ups can run with uncommitted changes. Both require the original folder and branch, no active Git operation, and no competing repository mutations. Codex is instructed to preserve existing work and build on it where relevant. Execution uses the workspace-write sandbox, disabled hooks/plugins/apps, an isolated environment, and a repository execution lease. Each turn has a 15-minute timeout and a bounded event stream. Changes stay on disk for review.

Task history, session identity, replies, and activity are saved atomically in the native profile. Selected tasks and unfinished reply drafts are remembered separately per repository and task. Interrupted runs show a recovery message and stopped activity. The composer supports Command/Ctrl+Enter, and the conversation follows new activity only while the user is near the bottom.

## Tests and diagnostics

Android device discovery, setup, and Maestro runs share one SDK selection. An explicit `ANDROID_HOME` (or legacy `ANDROID_SDK_ROOT`) takes precedence. Otherwise, inlark checks the standard Android Studio locations, SDK platform-tools on `PATH`, and Homebrew/system SDK locations, preferring a complete SDK over a partial installation. Both SDK variables and the tool search path are set for each device process, including when inlark is opened from a desktop launcher. Device creation checks for Platform-Tools, Emulator, and Command-line Tools first and explains which component to install. Native access for Maestro’s Java dependencies is enabled only in the Maestro launcher.

The **Run check** runner executes checks in a Docker container, using a private snapshot of the current working files. There are no host bind mounts, forwarded application credentials, published ports, privileged containers, or Docker socket mounts. Only local Unix-socket and Windows named-pipe Docker contexts are supported. Files ignored by Git, local dependency folders, environment files, credential configuration files, and prior test outputs are excluded. Symbolic links are omitted. A snapshot is limited to 256 MB, 20,000 files, and 32 MB per file.

Codex setup, screen discovery, user-flow discovery, and exploratory testing prefer **Maestro for iOS and Android**, including React Native and Expo native builds. They reuse or create `.maestro/` YAML flows with deterministic fixtures and assertions against an actual installed test build. Playwright handles browser-specific journeys; a browser pass does not establish native behavior. Unit tests keep their existing runner. Native desktop apps require appropriate desktop automation rather than assuming Maestro can control their windows.

Maestro device sessions run separately from Docker. **Run Maestro** discovers runnable .maestro/ YAML and connected Android devices or booted iOS simulators, requires a selected device and 1–100 selected tests, and runs the installed local CLI with explicit JUnit and artifact output paths. The device picker includes **Create test device** and **Refresh devices**. Device setup invokes the installed local `maestro start-device --platform ios|android`, with an optional whole-number iOS major version or Android API level (Maestro chooses the matching runtime), streams bounded setup output, and refreshes running devices when it finishes. iOS setup is offered on macOS; Android setup is available on all hosts supported by the installed Maestro CLI. Xcode/iOS runtimes or the Android SDK/system image must already be installed. Setup uses Maestro’s default device model and reuses a matching stopped device without `--force-create`; existing devices are never replaced. A single newly discovered device is selected automatically; ambiguous or reused devices require an explicit choice. Setup has a five-minute limit and shares the repository execution lease with runs and tasks. It does not install an app, upload to Maestro Cloud, or substitute a browser for a native device. Android runs build and install the current checkout automatically; iOS runs require an installed simulator build. Runs have a 30–1,800 second limit, streamed bounded output, cancellation, and the shared execution lease that prevents competing app Git/task mutations. History survives restart; incomplete selections, skipped cases, missing JUnit, cancellation, and older revisions never become full passing evidence. Native artifacts are profile-owned and removed when their history entries expire.

Workflows list actual documented user journeys beside their Maestro coverage. Discover flows inspects routes, navigation, existing tests, and app configuration; it documents journeys and creates meaningful missing native tests with deterministic fixtures, assertions, reset instructions, and visual capture where supported. A version 1 flow can include `"maestro": {"files": [".maestro/onboarding.yaml"]}` (up to 20 linked YAML files); omission/null keeps older catalogs compatible. Runnable scripts without a documented journey remain visible as unlinked tests. Create test prepares a Codex task for a journey with missing coverage. A passing subset does not verify the entire mapped flow. Run again preserves the prior file selection and device and refuses to silently switch to another device.

Android runs automatically prepare the latest app from the linked checkout, including uncommitted changes, install it on the selected device, and then run the chosen Maestro flows. There is one Run action and no APK picker. The result shows Build → Install → Test progress, with streamed output and cancellation throughout. Build preparation has a separate 30-minute budget, followed by the selected test time limit. Missing or failed builds never fall back to an older APK or fabricate failed test cases.

Expo projects use their installed CLI and locked dependencies. Android builds select a local JDK 17 or 21, keeping a supported `JAVA_HOME` selection or preferring JDK 17 from standard installations, package managers, Android Studio, and Java on `PATH`. A project’s Gradle daemon criteria must select 17 or 21 and require a matching installed JDK. The selected home is also passed as a Gradle command-line property so user/project `gradle.properties` cannot silently choose a different runtime. Java 24+ is avoided because its native-access warning can fail Android Gradle Plugin’s Prefab configuration. The selected JDK is logged and scoped to build processes and their children; system Java and Maestro’s runtime are unchanged. Runner-owned generated Android projects are regenerated cleanly when source/configuration changes, moving existing Gradle/native caches out and back rather than duplicating them. Tracked native projects and untracked native edits are preserved. React Native/Expo APKs include JavaScript for standalone execution; native Android projects use a locally signed debug build. Gradle runs incrementally in the same checkout and targets the selected device’s ABI. The build’s output metadata identifies the exact APK and application ID; arbitrary old APKs are never discovered by modification time. Installation uses `adb install -r`, keeps app data, and verifies the selected test app IDs afterward. An APK hash receipt is retained with the run. Signing/version incompatibilities stop with the actual error instead of uninstalling an existing app.

iOS sessions retain installed-app checks and require a simulator build installed through Xcode. Variable or unsupported app IDs are explicitly unchecked until Maestro resolves them.

Maestro JUnit cases are bound to selected YAML by unambiguous flow names (or the single selected file). Missing/ambiguous selected-flow cases remain partial even when the CLI exits zero. Failure screenshots and finalized PNG/JPEG/WebP or MP4/WebM artifacts are collected from the current run directory and exposed as run evidence. Individual exploratory findings and normalized QA findings can link their own precise captures. A session recording remains labeled as session evidence. Codex documents build/install steps, actual commands and results, and any runtime/sandbox blocker.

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
