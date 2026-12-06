# Repository workflows

Linked repositories open in the main work area. Changes, Dependencies, Tests, Screens, and Codex tasks share the same repository identity. Fetch, Pull, and Push form one toolbar group; local refresh and folder options are secondary controls.

Dependency checks are saved atomically per repository in the native app profile. Reopening Dependencies restores the last successful report without requesting npm again. The saved check date stays visible; Check again refreshes the report. Search, filtering, and eligible package selections are remembered separately for each repository. A failed refresh keeps the previous report.

## Tests and diagnostics

Tests run in a Docker container, using a private snapshot of the current working files. There are no host bind mounts, forwarded application credentials, published ports, privileged containers, or Docker socket mounts. Only local Unix-socket and Windows named-pipe Docker contexts are supported. Files ignored by Git, local dependency folders, environment files, credential configuration files, and prior test outputs are excluded. Symbolic links are omitted. A snapshot is limited to 256 MB, 20,000 files, and 32 MB per file.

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
      "capturedAt": "2026-12-06T00:00:00Z",
      "features": ["draft-recovery"]
    }
  ]
}
```

The manifest above is a schema example, not a claim that this capture exists. A real manifest includes only actual images and capture metadata. inlark displays PNG, JPEG, and WebP files up to 8 MB, validates paths against the checkout, and does not load arbitrary image URLs or SVG content. The gallery supports search, theme filtering, and full-image inspection. Capture files remain available for ordinary Git review and version control.

## Persistence

Native check configuration, commands, run metadata, results, coverage, and bounded logs survive app restarts in the app profile. History retains up to 40 recent runs across repositories within a 12 MB budget, pruning older completed runs when needed. Individual detailed reports have a 2 MB budget and are explicitly marked partial when shortened. An app interruption marks unfinished runs interrupted instead of claiming success.

Repository captures and feature mappings live in the checkout. Repository-scoped browser preferences remember the open workspace, selected check and run, result filters, coverage level, gallery filters and selection, and unfinished settings and Codex-task drafts. Reopening the workspace restores those preferences while revalidating native data. A new run adds history and preserves older results.

## Validation boundaries

Pure and native tests cover snapshot exclusions, command/report isolation, report parsing, history persistence and pruning, partial evidence, screen path validation, preference restoration, feature matching, and IPC identity. A live Docker daemon is needed to verify image builds and container execution on a real project. Native packaging and each project's test tooling still require platform-specific checks.
