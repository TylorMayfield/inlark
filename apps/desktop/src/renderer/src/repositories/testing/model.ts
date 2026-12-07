import type {
  CheckConfiguration,
  CheckProfile,
  CheckRun,
  FeatureTestMapping,
  RepositoryTaskDraft,
} from '@inlark/core'
import { applicationTestingGuidance, maestroCaptureGuidance } from './testing-guidance'

export function configurationPreference(value: unknown): value is CheckConfiguration {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return (
    typeof v.dockerfile === 'string' &&
    typeof v.timeoutSeconds === 'number' &&
    Number.isFinite(v.timeoutSeconds) &&
    typeof v.allowNetwork === 'boolean' &&
    Array.isArray(v.profiles) &&
    v.profiles.length > 0 &&
    v.profiles.length <= 40 &&
    v.profiles.every((item: unknown) => {
      if (!item || typeof item !== 'object') return false
      const p = item as Record<string, unknown>
      return (
        ['id', 'name', 'command', 'directory', 'reportPath', 'coveragePath'].every(
          (key) => typeof p[key] === 'string' && (p[key] as string).length <= 4000,
        ) && ['unit', 'e2e', 'diagnostic', 'custom'].includes(String(p.kind))
      )
    })
  )
}

export const checkActive = (state: string) =>
  ['preparing', 'building', 'running', 'cancelling'].includes(state)
export const runState = (state: string) =>
  ({
    preparing: 'Preparing',
    building: 'Building image',
    running: 'Running',
    cancelling: 'Stopping',
    passed: 'Passed',
    failed: 'Failed',
    cancelled: 'Cancelled',
    interrupted: 'Interrupted',
  })[state] ?? state
export function elapsed(run: CheckRun) {
  const seconds = Math.max(0, Math.round(((run.finishedAt ?? Date.now()) - run.startedAt) / 1000))
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}
export function matchesTest(pattern: string, value: string) {
  if (!pattern.trim()) return false
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')
  try {
    return new RegExp(escaped, 'i').test(value)
  } catch {
    return false
  }
}
export function featureCoverage(
  features: FeatureTestMapping[],
  runs: CheckRun[],
  branch: string | null,
) {
  const latest = (kind: string) =>
    runs.find(
      (r) =>
        r.profile.kind === kind &&
        !r.maestro &&
        !checkActive(r.state) &&
        r.state !== 'cancelled' &&
        r.state !== 'interrupted' &&
        r.branch === branch,
    )
  const unit = latest('unit'),
    e2e = latest('e2e')
  return {
    unit,
    e2e,
    rows: features.map((feature) => {
      const mapped = (patterns: string[], run?: CheckRun) => {
        const tests =
          run?.tests.filter((test) =>
            patterns.some((pattern) =>
              matchesTest(pattern, `${test.file} ${test.suite} ${test.name}`),
            ),
          ) ?? []
        return {
          total: tests.length,
          passed: tests.filter((t) => t.state === 'passed').length,
          failed: tests.filter((t) => t.state === 'failed').length,
          configured: patterns.length > 0,
          partial: run?.partial === true,
        }
      }
      return { ...feature, unit: mapped(feature.unit, unit), e2e: mapped(feature.e2e, e2e) }
    }),
  }
}
export const customProfile = (): CheckProfile => ({
  id: `custom-${Date.now()}`,
  name: 'Custom check',
  kind: 'custom',
  command: '',
  directory: '.',
  reportPath: '',
  coveragePath: '',
})
export function setupTestTask(): RepositoryTaskDraft {
  return {
    title: 'Set up application tests and coverage',
    prompt: `Inspect this repository's frameworks, package manager, test suites, and native requirements. ${applicationTestingGuidance} For unit tests and supported web checks, create or improve .inlark/Dockerfile.tests for repeatable tests in Docker. Use a Node or Playwright image whose version matches this project's installed tools; install dependencies from its lockfile. The build context is a private copy of ordinary Git files, excluding .git, node_modules, .env files and local credential files. Never require host mounts, the Docker socket, privileged mode, credentials, or a hosted service. Put the project and installed dependencies at /workspace. inlark starts /bin/sh -lc with the selected check command in that directory.\n\nMake unit tests and browser E2E tests non-interactive. Configure JSON test results (.inlark-results/unit.json and .inlark-results/e2e.json) and Istanbul JSON-summary coverage (coverage/coverage-summary.json for unit tests, coverage/e2e/coverage-summary.json for E2E when instrumentation supports it). Do not claim E2E coverage exists unless instrumentation produces it. Support React Doctor and Expo Doctor when relevant; disable telemetry. Build the image and prove the relevant checks when Docker is available; report any unavailable runtime. Document exact commands and report paths. Leave all changes uncommitted for review.`,
  }
}
export function featureMappingTask(): RepositoryTaskDraft {
  return {
    title: 'Map feature coverage to existing tests',
    prompt: `Identify this application's real user-facing features and the existing unit and E2E tests that exercise them. Create .inlark/features.json as {"version":1,"features":[{"id":"stable-id","name":"Feature name","unit":["unit test path or title pattern"],"e2e":["E2E test path or title pattern"],"screens":["screen-id"]}]}. Patterns match test file, suite, and title and support * wildcards. Empty arrays are appropriate where no tests exist. Do not invent passing tests or infer feature completeness from line coverage. Reuse screen IDs from .inlark/screens/manifest.json when available. Add meaningful missing tests only where justified, run relevant checks, and leave all changes uncommitted for review.`,
  }
}
export function captureScreensTask(): RepositoryTaskDraft {
  return {
    title: 'Discover and capture application screens',
    prompt: `Identify the app's routes, main screens, and important states from its actual code. Add a repeatable capture workflow using safe deterministic fixture data with no real account credentials. ${applicationTestingGuidance} ${maestroCaptureGuidance} Use Playwright and Docker where available for browser captures only. Start the app and capture actual rendered screens; do not generate or fabricate screenshots. Inspect the app's actual platform and device configuration first (including Expo configuration, iOS device families, supported interface orientations, and responsive layouts where relevant). Capture desktop, phone, and iPad separately only where the app supports them; use tablet for other tablet targets. Capture dark and light themes where supported. For each supported device type, capture portrait and landscape only if the app supports those orientations. Respect portrait-only or landscape-only locks and device-specific orientation support. A narrow desktop viewport alone does not prove phone or iPad support. Use an appropriate simulator/device runtime for native apps; do not present a browser rendering as a native capture. If a required runtime is unavailable, report the limitation and omit those captures rather than simulating support. Keep images reasonably sized (PNG, JPEG, or WebP, at most 8 MB each).\n\nSave the workflow and images in the repository. Save images under .inlark/screens/ and write .inlark/screens/manifest.json with this schema: {"version":1,"screens":[{"id":"unique-screen-state-device-orientation-theme","title":"Screen name","route":"/route","file":".inlark/screens/name.png","width":1440,"height":900,"theme":"dark","deviceType":"desktop","capturedAt":"ISO date","features":["feature-id"]}]}. Set deviceType on every new capture to desktop, phone, ipad, or tablet based on the actual capture target. Orientation is derived from the real image width and height, so record the dimensions after rotation accurately. Use distinct IDs and filenames for each device, orientation, screen state, and theme, preserving existing captures for other supported variants. Document which devices and orientations are supported, the evidence from app configuration, and any capture gaps alongside the workflow. Use real capture timestamps and dimensions. Include only images that were actually captured. Explain any inaccessible screens. Screens are displayed directly in inlark from this manifest. Link feature IDs from .inlark/features.json when it exists. Never commit secrets, account data, or browser session files. Run the capture workflow if the runtime is available and leave all changes uncommitted for review.`,
  }
}
