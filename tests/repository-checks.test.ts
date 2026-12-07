import { describe, expect, it, vi } from 'vitest'
import type { CheckRun, FeatureTestMapping } from '@inlark/core'
import {
  captureScreensTask,
  configurationPreference,
  featureCoverage,
  matchesTest,
  setupTestTask,
} from '../apps/desktop/src/renderer/src/repositories/testing/model'
import { createRepositoryServices } from '../apps/desktop/src/renderer/src/repositories/services'

const profile = {
  id: 'unit',
  name: 'Unit tests',
  kind: 'unit' as const,
  command: 'npm test',
  directory: '.',
  reportPath: 'unit.json',
  coveragePath: '',
}
const run = (patch: Partial<CheckRun>): CheckRun => ({
  id: 'run',
  repositoryId: 'repo',
  profile,
  branch: 'main',
  commit: 'sha',
  state: 'passed',
  startedAt: 10,
  finishedAt: 20,
  exitCode: 0,
  log: '',
  message: null,
  tests: [],
  coverage: null,
  ...patch,
})
const features: FeatureTestMapping[] = [
  {
    id: 'drafts',
    name: 'Draft recovery',
    unit: ['draft*.test.ts'],
    e2e: ['draft-recovery'],
    screens: ['draft-editor'],
  },
]
const test = {
  name: 'restores the draft',
  file: 'draft-storage.test.ts',
  suite: 'drafts',
  state: 'passed' as const,
  durationMs: 4,
  message: null,
}
describe('repository checks', () => {
  it('marks feature evidence incomplete when stored reports omitted test rows', () => {
    const result = featureCoverage(
      features,
      [run({ partial: true, state: 'failed', tests: [test] })],
      'main',
    )
    expect(result.rows[0].unit).toMatchObject({ total: 1, passed: 1, partial: true })
  })
  it('matches explicit feature patterns without interpreting regex syntax', () => {
    expect(matchesTest('draft*.test.ts', test.file)).toBe(true)
    expect(matchesTest('[draft]', 'unrelated')).toBe(false)
    expect(matchesTest('', test.file)).toBe(false)
  })
  it('separates unit and E2E evidence and does not borrow runs from another branch', () => {
    const runs = [
      run({ branch: 'other', tests: [test] }),
      run({ id: 'unit', tests: [test] }),
      run({
        id: 'e2e',
        profile: { ...profile, kind: 'e2e' },
        tests: [{ ...test, file: 'draft-recovery.spec.ts', state: 'failed' }],
      }),
    ]
    const result = featureCoverage(features, runs, 'main')
    expect(result.unit?.id).toBe('unit')
    expect(result.rows[0].unit).toMatchObject({ total: 1, passed: 1, failed: 0 })
    expect(result.rows[0].e2e).toMatchObject({ total: 1, passed: 0, failed: 1 })
    expect(featureCoverage(features, [], 'main').rows[0].unit.total).toBe(0)
  })
  it('ignores interrupted runs when finding feature evidence', () => {
    const result = featureCoverage(features, [run({ state: 'interrupted', tests: [test] })], 'main')
    expect(result.unit).toBeUndefined()
    expect(result.rows[0].unit).toMatchObject({ total: 0, configured: true })
  })
  it('asks Codex for real captures and reproducible container setup', () => {
    expect(setupTestTask().prompt).toContain('.inlark/Dockerfile.tests')
    expect(setupTestTask().prompt).toContain('Never require host mounts')
    expect(captureScreensTask().prompt).toContain('do not generate or fabricate screenshots')
    expect(captureScreensTask().prompt).toContain('.inlark/screens/manifest.json')
    expect(captureScreensTask().prompt).toContain('actually captured')
    expect(captureScreensTask().prompt).toContain('"deviceType":"desktop"')
    expect(captureScreensTask().prompt).toContain('device-specific orientation support')
    expect(captureScreensTask().prompt).toContain(
      'do not present a browser rendering as a native capture',
    )
    for (const task of [setupTestTask(), captureScreensTask()]) {
      expect(task.prompt).toContain('Prefer Maestro for iOS, Android, React Native, and Expo')
      expect(task.prompt).toContain('Its container scan action remains Docker-only')
      expect(task.prompt).toContain('Do not bypass the task sandbox to access a device')
    }
  })
  it('validates restored settings instead of trusting arbitrary browser data', () => {
    expect(configurationPreference({ profiles: ['invalid'] })).toBe(false)
    expect(
      configurationPreference({
        dockerfile: '.inlark/Dockerfile.tests',
        timeoutSeconds: 900,
        allowNetwork: true,
        profiles: [profile],
      }),
    ).toBe(true)
  })
  it('scopes runner, settings, cancellation, and screenshots to repository identity', async () => {
    const invoke = vi.fn(async <T>() => undefined as T)
    const services = createRepositoryServices(invoke, true)
    await services.checks.environment('123')
    await services.checks.runs('123')
    await services.checks.start('123', 'unit')
    await services.checks.cancel('123', 'run')
    await services.checks.screens('123')
    await services.checks.image('123', 'inbox')
    expect(invoke.mock.calls).toEqual([
      ['repository_check_environment', { repositoryId: '123' }],
      ['repository_check_runs', { repositoryId: '123' }],
      ['repository_check_start', { repositoryId: '123', profileId: 'unit' }],
      ['repository_check_cancel', { repositoryId: '123', runId: 'run' }],
      ['repository_screens', { repositoryId: '123' }],
      ['repository_screen_image', { repositoryId: '123', screenId: 'inbox' }],
    ])
  })
})
