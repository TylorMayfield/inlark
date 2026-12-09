import type { ScannedScreen } from '@inlark/core'
import {
  exploreScreenTask,
  screenTestTask,
} from '../apps/desktop/src/renderer/src/repositories/testing/flow-tasks'
import { describe, expect, it, vi } from 'vitest'
import type {
  ApplicationFlow,
  CheckRun,
  ExploratorySession,
  LocalRepositoryStatus,
  QaReport,
} from '@inlark/core'
import {
  screenGaps,
  currentEntries,
  currentIssues,
  entryIssues,
  fixIssueTask,
  flowTestResult,
  qaEntries,
  type QaSnapshot,
} from '../apps/desktop/src/renderer/src/repositories/testing/qa-hub-model'
import { featureCoverage } from '../apps/desktop/src/renderer/src/repositories/testing/model'
import { loadQaSnapshot } from '../apps/desktop/src/renderer/src/qa/useQaPortfolio'
import { createRepositoryServices } from '../apps/desktop/src/renderer/src/repositories/services'
import {
  activeWorkspaceModule,
  workspaceModules,
} from '../apps/desktop/src/renderer/src/native-mail/navigation/workspace-modules'

const status: LocalRepositoryStatus = {
  path: '/fixture',
  branch: 'main',
  head: 'abc',
  indexVersion: 'i',
  worktreeVersion: 'w',
  branches: ['main'],
  upstream: null,
  ahead: 0,
  behind: 0,
  changes: [],
  operation: null,
  author: null,
  lastCommit: null,
  requiresSigning: false,
}
const test = (file = '.maestro/save.yaml', state: 'passed' | 'failed' | 'skipped' = 'passed') => ({
  name: 'Save progress',
  file,
  suite: '',
  state,
  durationMs: 1,
  message: 'Observed fixture outcome',
})
const run = (patch: Partial<CheckRun> = {}): CheckRun => ({
  id: 'run',
  repositoryId: 'app',
  profile: {
    id: 'maestro-save',
    name: 'Maestro',
    kind: 'e2e',
    command: 'maestro test',
    directory: '.',
    reportPath: '',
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
  tests: [test()],
  coverage: null,
  maestro: {
    flowId: 'save',
    files: ['.maestro/save.yaml'],
    deviceId: 'device',
    platform: 'ios',
    artifacts: [{ kind: 'image', file: '.inlark/qa/media/issue.png', caption: 'Run screenshot' }],
  },
  ...patch,
})
const snapshot = (): QaSnapshot => ({
  app: {
    projectId: 'project',
    projectName: 'Fixture',
    repository: {
      id: 'app',
      name: 'App',
      owner: 'owner',
      provider: 'github',
      description: null,
      defaultBranch: 'main',
      private: true,
      archived: false,
    },
  },
  status,
  runs: [],
  tasks: [],
  screens: [],
  errors: [],
  loading: false,
  environment: {
    configuration: {
      dockerfile: 'Dockerfile',
      timeoutSeconds: 30,
      allowNetwork: false,
      profiles: [],
    },
    dockerAvailable: true,
    dockerfileExists: true,
    features: [],
    qaReports: [],
  },
  catalog: { flows: [], explorations: [], warnings: [] },
  maestro: {
    installed: true,
    devices: [{ id: 'device', name: 'Fixture device', platform: 'ios' }],
    scripts: [
      { file: '.maestro/save.yaml', name: 'Save progress', appId: 'fixture' },
      { file: '.maestro/relaunch.yaml', name: 'Relaunch', appId: 'fixture' },
    ],
    error: null,
  },
})
const flow: ApplicationFlow = {
  id: 'save',
  title: 'Save progress',
  goal: 'Save and return',
  status: 'discovered',
  platform: 'ios',
  sourceCommit: 'abc',
  updatedAt: '2026-12-07T12:00:00Z',
  preconditions: [],
  steps: [{ action: 'Save', expected: 'Saved' }],
  notes: '',
  recording: null,
  maestro: { files: ['.maestro/save.yaml', '.maestro/relaunch.yaml'] },
}
const session = (id: string): ExploratorySession => ({
  id,
  title: id,
  charter: 'Explore',
  status: 'completed',
  platform: 'ios',
  sourceCommit: 'abc',
  updatedAt: '2026-12-07T12:00:00Z',
  flowIds: [],
  summary: 'Observed fixture results',
  cases: [],
  findings: [
    {
      id: 'issue',
      title: `Issue ${id}`,
      severity: 'medium',
      reproducibility: 'reproduced',
      steps: ['Save'],
      expected: 'Saved',
      actual: 'Lost',
    },
  ],
  recording: null,
})

describe('Code QA hub', () => {
  it('keeps QA and Revenue inside Code rather than adding global sidebar destinations', () => {
    expect(workspaceModules.map((module) => module.id)).not.toContain('qa')
    expect(workspaceModules.map((module) => module.id)).not.toContain('revenue')
    expect(activeWorkspaceModule('qa', false)).toBe('code')
    expect(activeWorkspaceModule('revenue', false)).toBe('code')
  })
  it('requires the full mapped flow and measured cases before showing Passed', () => {
    const value = snapshot()
    value.runs = [run()]
    expect(flowTestResult(value, flow).label).toBe('Partial coverage')
    const full = run({
      tests: [test(), test('.maestro/relaunch.yaml')],
      maestro: { ...run().maestro!, files: flow.maestro!.files },
    })
    value.runs = [full]
    expect(flowTestResult(value, flow).label).toBe('Passed')
    value.runs = [{ ...full, partial: true }]
    expect(flowTestResult(value, flow).label).toBe('Partial coverage')
    value.runs = [{ ...full, tests: [test(), test('.maestro/relaunch.yaml', 'skipped')] }]
    expect(flowTestResult(value, flow).label).toBe('Partial coverage')
    value.runs = [{ ...full, commit: 'older' }]
    expect(flowTestResult(value, flow).label).toBe('Older revision')
    value.runs = [{ ...full, maestro: { ...full.maestro!, platform: 'android' } }]
    expect(flowTestResult(value, flow).label).toBe('Other platform')
    value.runs = [{ ...full, maestro: { ...full.maestro!, flowId: null } }]
    expect(flowTestResult(value, flow).label).toBe('Passed')
    value.runs = [{ ...full, tests: [test('unmapped')] }]
    expect(flowTestResult(value, flow).label).toBe('Partial coverage')
  })
  it('keeps missing files and missing Maestro state distinct from untested flows', () => {
    const value = snapshot()
    value.maestro!.scripts = []
    expect(flowTestResult(value, flow).label).toBe('Test file missing')
    value.maestro = undefined
    expect(flowTestResult(value, flow).label).toBe('Tests unavailable')
    expect(flowTestResult(value, { ...flow, maestro: null }).label).toBe('No test linked')
  })
  it('retains all unresolved exploratory findings on the reviewed revision', () => {
    const value = snapshot()
    value.catalog!.explorations = [
      session('first'),
      session('second'),
      { ...session('historical'), sourceCommit: 'older' },
    ]
    expect(
      currentIssues(value)
        .map((issue) => issue.title)
        .sort(),
    ).toEqual(['Issue first', 'Issue second'])
  })
  it('does not borrow a report from another branch when its ID matches a current check', () => {
    const value = snapshot()
    value.runs = [run()]
    value.environment!.qaReports = [
      {
        id: 'run',
        provider: 'maestro',
        title: 'Old report',
        status: 'completed',
        summary: 'Old',
        branch: 'release',
        sourceCommit: 'older',
        updatedAt: '2026-12-07T12:00:00Z',
        runtime: 'fixture',
        checks: null,
        findings: [],
      } satisfies QaReport,
    ]
    expect(currentEntries(value).map((entry) => entry.kind)).toEqual(['check'])
  })
  it('preserves issue evidence and keeps a generated fix task visible in Runs', () => {
    const value = snapshot()
    value.runs = [run({ state: 'failed', tests: [test(undefined, 'failed')] })]
    const issue = currentIssues(value)[0]!
    expect(issue.evidence[0]).toMatchObject({
      source: 'check',
      kind: 'image',
      entryId: 'run',
      index: 0,
    })
    const draft = fixIssueTask(issue)
    value.tasks = [
      {
        ...draft,
        id: 'fix',
        repositoryId: 'app',
        path: '/fixture',
        branch: 'main',
        createdAt: 500,
        state: 'queued',
        result: null,
      },
    ]
    expect(
      qaEntries(value).some((entry) => entry.kind === 'task' && entry.value.id === 'fix'),
    ).toBe(true)
    expect(draft.prompt.length).toBeLessThan(16000)
    expect(entryIssues(qaEntries(value).find((entry) => entry.kind === 'check')!)[0]!.title).toBe(
      'Save progress',
    )
  })
  it('does not count native Maestro passes as browser test coverage', () => {
    const native = run()
    expect(
      featureCoverage(
        [{ id: 'save', name: 'Save', unit: [], e2e: ['*'], screens: [] }],
        [native],
        'main',
      ).rows[0]!.e2e.total,
    ).toBe(0)
  })
  it('retains known failures during an active or incomplete rerun until a complete result replaces them', () => {
    const value = snapshot()
    const failed = run({
      id: 'failed',
      startedAt: 100,
      state: 'failed',
      tests: [test(undefined, 'failed')],
    })
    value.runs = [run({ id: 'active', startedAt: 200, state: 'running', tests: [] }), failed]
    expect(currentIssues(value)).toHaveLength(1)
    value.runs = [run({ id: 'partial', startedAt: 300, partial: true, tests: [] }), failed]
    expect(currentIssues(value)).toHaveLength(1)
    value.runs = [run({ id: 'fixed', startedAt: 400 }), failed]
    expect(currentIssues(value)).toHaveLength(0)
  })
  it('keeps successful evidence when one source is unreadable, rather than reporting a clean app', async () => {
    const value = snapshot()
    const services = createRepositoryServices(async <T>(command: string) => {
      if (command === 'repository_local_status') return status as T
      if (command === 'repository_tasks') return [] as T
      if (command === 'repository_check_runs')
        return [run({ state: 'failed', tests: [test(undefined, 'failed')] })] as T
      if (command === 'repository_check_environment') return value.environment as T
      if (command === 'repository_screens') return { screens: [], warnings: [] } as T
      if (command === 'repository_maestro_environment') return value.maestro as T
      throw new Error('Malformed flow manifest')
    }, true)
    const loaded = await loadQaSnapshot(services, value.app)
    expect(loaded.runs).toHaveLength(1)
    expect(loaded.errors.length).toBeGreaterThan(0)
    expect(currentIssues(loaded)).toHaveLength(1)
  })
  it('uses IDs and selected device/files for native requests, never renderer-supplied artifact paths', async () => {
    const invoke = vi.fn(async <T>() => undefined as T)
    const services = createRepositoryServices(invoke, true)
    const request = {
      flowId: 'save',
      files: ['.maestro/save.yaml'],
      deviceId: 'fixture-device',
      timeoutSeconds: 900,
    }
    await services.flows.runMaestro('app', request)
    await services.checks.evidence('app', 'check', 'run', '', 0)
    expect(invoke.mock.calls).toEqual([
      ['repository_maestro_start', { repositoryId: 'app', request }],
      [
        'repository_qa_evidence',
        { repositoryId: 'app', source: 'check', entryId: 'run', findingId: '', index: 0 },
      ],
    ])
  })
  it('creates a device through native setup and stops forwarding output after the request finishes', async () => {
    const output = vi.fn()
    const result = { environment: snapshot().maestro!, deviceId: 'new-device', error: null }
    let receive = (_chunk: string) => {}
    const channel = { fixture: true }
    const invoke = vi.fn(async <T>() => {
      receive('Starting the runtime\n')
      return result as T
    })
    const services = createRepositoryServices(invoke, true, undefined, (callback) => {
      receive = callback
      return channel
    })
    const request = { platform: 'android' as const, osVersion: '35' }
    expect(await services.flows.createMaestroDevice('app', request, output)).toBe(result)
    expect(invoke.mock.calls).toEqual([
      ['repository_maestro_create_device', { repositoryId: 'app', request, onOutput: channel }],
    ])
    expect(output).toHaveBeenCalledExactlyOnceWith('Starting the runtime\n')
    receive('Late output after completion\n')
    expect(output).toHaveBeenCalledTimes(1)
  })
})

describe('screen scan', () => {
  const screen: ScannedScreen = {
    id: '#settings',
    app: '',
    framework: 'Expo Router',
    name: 'Settings',
    route: '/settings',
    group: 'Stack',
    presentation: 'screen',
    file: 'app/settings.tsx',
    line: 1,
    params: [],
    linksIn: [],
    linksOut: [],
    controls: [
      {
        kind: 'button',
        label: 'Delete account',
        testId: null,
        identified: false,
        risky: true,
        file: 'app/settings.tsx',
        line: 4,
      },
    ],
    tests: [],
    captures: [],
    entry: false,
    resolved: true,
  }

  it('keeps gaps apart from findings and warns explorers off destructive controls', () => {
    expect(screenGaps(screen)).toEqual(['untested', 'unreached', 'unidentified'])
    expect(screenGaps({ ...screen, entry: true, tests: ['a.yaml'], controls: [] })).toEqual([])
    const task = exploreScreenTask(screen)
    expect(task.prompt).toContain('Delete account (app/settings.tsx:4)')
    expect(task.prompt.length).toBeLessThan(16_000)
    expect(screenTestTask(screen).prompt.length).toBeLessThan(16_000)
  })

  it('reports only code problems as findings', () => {
    const snapshot: QaSnapshot = {
      app: {
        projectId: 'p',
        projectName: 'p',
        repository: { id: 'r', name: 'App' } as QaSnapshot['app']['repository'],
      },
      status: { branch: 'main', head: 'abc' } as QaSnapshot['status'],
      runs: [],
      screens: [],
      tasks: [],
      errors: [],
      loading: false,
      scan: { scannedAt: 1, screens: [screen], problems: [], computedLinks: 0, notes: [] },
    }
    expect(currentIssues(snapshot)).toEqual([])
    snapshot.scan!.problems = [
      {
        id: 'x',
        title: 'Navigation to a missing screen: /gone',
        detail: 'detail',
        screenId: screen.id,
        file: 'app/settings.tsx',
        line: 9,
      },
    ]
    expect(currentIssues(snapshot)).toMatchObject([
      { state: 'From code', file: 'app/settings.tsx:9' },
    ])
  })
})
