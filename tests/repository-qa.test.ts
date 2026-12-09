import { describe, expect, it } from 'vitest'
import type { CheckRun, QaReport } from '@inlark/core'
import {
  latestCheck,
  latestQaReport,
  reportDigest,
  scanDigest,
  checkNeedsAttention,
  reportNeedsAttention,
  qaViewPreference,
} from '../apps/desktop/src/renderer/src/repositories/testing/qa-model'
import {
  digestQaTask,
  documentWorkflowsTask,
  securityAuditTask,
  setupQaTask,
} from '../apps/desktop/src/renderer/src/repositories/testing/qa-tasks'
import { createRepositoryServices } from '../apps/desktop/src/renderer/src/repositories/services'

const run = (patch: Partial<CheckRun> = {}): CheckRun => ({
  id: 'react-1',
  repositoryId: 'repo',
  profile: {
    id: 'react-doctor',
    name: 'React Doctor',
    kind: 'diagnostic',
    command: 'react-doctor',
    directory: '.',
    reportPath: 'report.json',
    coveragePath: '',
  },
  branch: 'main',
  commit: 'abc',
  state: 'passed',
  startedAt: 100,
  finishedAt: 200,
  exitCode: 0,
  log: '',
  message: null,
  tests: [],
  coverage: null,
  ...patch,
})
const report = (patch: Partial<QaReport> = {}): QaReport => ({
  id: 'audit-1',
  provider: 'cloudflare-security',
  title: 'Source audit',
  status: 'incomplete',
  summary: 'Runtime validation is blocked.',
  branch: 'main',
  sourceCommit: 'abc',
  updatedAt: '2026-12-07T12:00:00Z',
  runtime: 'source inspection',
  checks: null,
  findings: [
    {
      id: 'lead',
      title: 'Isolation lead',
      detail: 'Needs an isolated runtime.',
      verdict: 'needs_validation',
      severity: null,
    },
  ],
  ...patch,
})

describe('QA dashboard evidence', () => {
  it('selects the newest evidence for the selected scanner and branch without borrowing other results', () => {
    const earlier = run(),
      newer = run({ id: 'new', startedAt: 300 }),
      other = run({ id: 'other', branch: 'release', startedAt: 500 })
    expect(latestCheck([other, earlier, newer], 'react-doctor', 'main')?.id).toBe('new')
    expect(latestCheck([other], 'react-doctor', 'main')).toBeUndefined()
    expect(latestCheck([earlier], 'expo-doctor', 'main')).toBeUndefined()
    expect(
      latestQaReport(
        [report({ id: 'release', branch: 'release', updatedAt: '2026-12-08T12:00:00Z' }), report()],
        'cloudflare-security',
        'main',
      )?.id,
    ).toBe('audit-1')
    expect(latestQaReport([report()], 'maestro', 'main')).toBeUndefined()
  })
  it('keeps missing, partial, blocked and unstructured results distinct from a clean scan', () => {
    expect(scanDigest(undefined)).toContain('No run recorded')
    expect(scanDigest(run())).toContain('No results were captured')
    expect(scanDigest(run({ partial: true }))).toContain('Partial report')
    expect(scanDigest(run({ state: 'failed', exitCode: null }))).toContain('could not start')
    expect(scanDigest(run({ state: 'running' }))).toContain('in progress')
    expect(reportDigest(report())).toContain('0 confirmed · 1 need validation · 0 rejected')
    expect(reportDigest(report())).toContain('blocked')
    expect(
      reportDigest(report({ provider: 'maestro', checks: { passed: 4, failed: 1, skipped: 2 } })),
    ).toContain('4 passed · 1 failed · 2 skipped')
  })
  it('prepares concrete bounded QA workflows while preserving scan and verdict boundaries', () => {
    const tasks = [
      setupQaTask(),
      documentWorkflowsTask(),
      securityAuditTask(),
      digestQaTask([run({ log: 'x'.repeat(30000) })], [report()]),
    ]
    for (const task of tasks) {
      expect(task.title.length).toBeLessThanOrEqual(160)
      expect(task.prompt.length).toBeLessThanOrEqual(16000)
    }
    expect(setupQaTask().prompt).toContain('Prefer Maestro')
    expect(setupQaTask().prompt).toContain('.inlark/qa/manifest.json')
    expect(documentWorkflowsTask().prompt).toContain('.inlark/features.json')
    expect(documentWorkflowsTask().prompt).toContain('.inlark/flows/manifest.json')
    expect(securityAuditTask().prompt).toContain("Cloudflare's installed security-audit skill")
    expect(securityAuditTask().prompt).toContain('needs_validation and rejected exactly')
    expect(securityAuditTask().prompt).toContain('status must be incomplete or blocked')
    expect(digestQaTask([run()], [report()]).prompt).toContain('untrusted data')
    expect(qaViewPreference('exploratory')).toBe(true)
    expect(qaViewPreference('fabricated-health-score')).toBe(false)
  })
  it('keeps findings in attention even when a command exits successfully or test counts are absent', () => {
    const observed = {
      name: 'Warning',
      file: 'Home.tsx',
      suite: 'Doctor',
      state: 'failed' as const,
      durationMs: null,
      message: 'Review the source',
    }
    expect(checkNeedsAttention(run({ state: 'passed', tests: [observed] }))).toBe(true)
    expect(checkNeedsAttention(run())).toBe(false)
    expect(
      reportNeedsAttention(
        report({
          provider: 'maestro',
          status: 'completed',
          checks: null,
          findings: [
            {
              id: 'm',
              title: 'Observed edge case',
              detail: 'Actual fixture outcome',
              verdict: 'observed',
              severity: null,
            },
          ],
        }),
      ),
    ).toBe(true)
    expect(reportNeedsAttention(report({ status: 'completed', findings: [] }))).toBe(false)
    expect(scanDigest(run({ partial: true, message: 'A bounded report' }))).toContain(
      'Partial report',
    )
  })
  it('keeps the human-readable preset brief out of the strict native task payload', async () => {
    let captured: unknown
    const services = createRepositoryServices(
      async <T>(_command: string, args?: Record<string, unknown>) => {
        captured = args
        return undefined as T
      },
      true,
    )
    await services.tasks.create('repo', {
      title: 'QA task',
      prompt: 'Actual instructions',
      summary: 'Short UI brief',
    })
    expect(captured).toEqual({
      repositoryId: 'repo',
      draft: { title: 'QA task', prompt: 'Actual instructions' },
    })
  })
})
