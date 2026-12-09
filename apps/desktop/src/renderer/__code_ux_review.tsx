// @ts-nocheck
// Development-only review of the actual Code components. All services are isolated fixtures.
import { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { TooltipProvider } from '@inlark/ui'
import '@inlark/ui/styles.css'
import './src/styles.css'
import { CodeLanding } from './src/CodeLanding'
import { CodeSidebar } from './src/CodeProjects'
import { ModuleRail } from './src/native-mail/navigation/ModuleRail'
import { WorkspaceSidebar, SidebarFooter } from './src/native-mail/navigation/WorkspaceSidebar'
import { RepositoryProvider } from './src/repositories/runtime'
import { createRepositoryServices } from './src/repositories/services'
import { RevenueCatProvider } from './src/revenuecat/runtime'
import { RevenueCache } from './src/revenuecat/cache'
import { createRevenueCatServices } from './src/revenuecat/services'
import capture from '../../../../.github/assets/inbox-dark.png?url'
import playerFixture from '../../../../.inlark/review/qa-player-fixture.mp4?url'

const now = Date.now(),
  head = '4a83fe927e6244ab95f3ab700038c7eb4829a551'
const projects = ['DokuDoku', 'PuppyOnTrack', 'LittleOnTrack'].map((name, index) => ({
  id: `qa-project-${index}`,
  name,
  items: [],
  repositories: [
    {
      id: `qa-repo-${index}`,
      provider: 'github',
      owner: 'TylorMayfield',
      name,
      defaultBranch: 'main',
      private: true,
      description: 'Review fixture repository',
    },
  ],
}))
// Illustrative scan of an imaginary Expo app. Only the first app is mapped.
function screenScan(id) {
  const at = (file, line = 1) => ({ file, line })
  const control = (label, testId, extra = {}) => ({
    kind: 'button',
    label,
    testId,
    identified: !!testId,
    risky: false,
    ...at('app/sample.tsx', 12),
    ...extra,
  })
  const screen = (key, name, route, group, file, extra = {}) => ({
    id: `#${key}`,
    app: '',
    framework: 'Expo Router',
    name,
    route,
    group,
    presentation: 'screen',
    ...at(file),
    params: [],
    linksIn: [],
    linksOut: [],
    controls: [],
    tests: [],
    captures: [],
    entry: false,
    resolved: true,
    ...extra,
  })
  const mapped = id.endsWith('0')
  return {
    scannedAt: now - 60000,
    computedLinks: mapped ? 1 : 0,
    notes: [],
    problems: mapped
      ? [
          {
            id: 'missing',
            title: 'Navigation to a missing screen: /upgrade',
            detail: 'app/settings.tsx:41 navigates to “/upgrade”, but no route file matches it.',
            screenId: '#settings',
            ...at('app/settings.tsx', 41),
          },
        ]
      : [],
    screens: mapped
      ? [
          screen('home', 'Home', '/', 'Tabs', 'app/(tabs)/index.tsx', {
            presentation: 'tab',
            entry: true,
            tests: ['.maestro/home.yaml'],
            linksOut: [{ target: '/book/*', screenId: '#book', ...at('app/(tabs)/index.tsx', 22) }],
            controls: [control('Continue reading', 'continue-reading')],
          }),
          screen('library', 'Library', '/library', 'Tabs', 'app/(tabs)/library.tsx', {
            presentation: 'tab',
            entry: true,
            controls: [control('Add book', null)],
          }),
          screen('book', 'Book · [id]', '/book/[id]', 'Stack', 'app/book/[id].tsx', {
            params: ['id'],
            linksIn: ['#home'],
            tests: ['.maestro/home.yaml', '.maestro/reading.yaml'],
          }),
          screen('settings', 'Settings', '/settings', 'Stack', 'app/settings.tsx', {
            presentation: 'modal',
            linksIn: ['#home'],
            linksOut: [{ target: '/upgrade', screenId: null, ...at('app/settings.tsx', 41) }],
            controls: [
              control('Daily goal', null, { kind: 'input' }),
              control('Save changes', 'save-settings'),
              control('Delete account', null, { risky: true }),
            ],
          }),
          screen('import', 'Import', '/import', 'Stack', 'app/import.tsx'),
        ]
      : [],
  }
}
const profiles = [
  {
    id: 'react',
    name: 'React Doctor',
    kind: 'diagnostic',
    command: 'react-doctor',
    directory: '.',
    reportPath: 'react.json',
    coveragePath: '',
  },
  {
    id: 'expo',
    name: 'Expo Doctor',
    kind: 'diagnostic',
    command: 'expo-doctor',
    directory: '.',
    reportPath: 'expo.json',
    coveragePath: '',
  },
  {
    id: 'unit',
    name: 'Unit tests',
    kind: 'unit',
    command: 'vitest run',
    directory: '.',
    reportPath: 'unit.json',
    coveragePath: '',
  },
]
const files = ['.maestro/onboarding.yaml', '.maestro/save-progress.yaml']
const makeRun = (repositoryId, id, profile, state, tests = [], extra = {}) => ({
  id,
  repositoryId,
  profile,
  branch: 'main',
  commit: head,
  state,
  startedAt: now - 180000,
  finishedAt: now - 160000,
  exitCode: state === 'failed' ? 1 : 0,
  log: 'UI preview fixture output. No real scan or device execution is claimed.',
  message: null,
  tests,
  coverage: null,
  ...extra,
})
const caseRow = (name, state, message = null) => ({
  name,
  state,
  message,
  file: '.maestro/save-progress.yaml',
  suite: 'Save progress',
  durationMs: 400,
})
const histories = new Map(
  projects.map((project, index) => {
    const id = project.repositories[0].id
    return [
      id,
      [
        makeRun(
          id,
          `react-${index}`,
          profiles[0],
          index === 0 ? 'failed' : 'passed',
          index === 0
            ? [
                caseRow(
                  'Restore keyboard focus after saving',
                  'failed',
                  'Sample finding: focus did not return to the next control. This is fixture data for the UI review.',
                ),
              ]
            : [],
        ),
        makeRun(id, `expo-${index}`, profiles[1], 'passed', [
          caseRow('Dependencies compatible', 'passed'),
        ]),
        ...(index === 0
          ? [
              makeRun(
                id,
                'maestro-save',
                {
                  ...profiles[2],
                  id: 'maestro-save',
                  name: 'Maestro',
                  kind: 'e2e',
                  command: 'maestro --device FIXTURE-IOS test .maestro/save-progress.yaml',
                },
                'failed',
                [
                  caseRow(
                    'Save and restore progress',
                    'failed',
                    'Sample finding for the issue panel. No real bug or device run is claimed.',
                  ),
                ],
                {
                  maestro: {
                    flowId: 'save-progress',
                    files: [files[1]],
                    deviceId: 'FIXTURE-IOS',
                    platform: 'ios',
                    artifacts: [
                      {
                        kind: 'video',
                        file: '.inlark/qa/media/fixture.mp4',
                        caption:
                          'Video player fixture · sample inlark screen, not a recorded native test',
                      },
                      {
                        kind: 'image',
                        file: '.inlark/qa/media/fixture.png',
                        caption: 'Screenshot fixture · sample inlark screen',
                      },
                    ],
                  },
                },
              ),
            ]
          : []),
      ],
    ]
  }),
)
const tasks = new Map(projects.map((project) => [project.repositories[0].id, []]))
const sampleTask = (repositoryId, id, title, state, result) => ({
  id,
  repositoryId,
  title,
  prompt: 'Sample task for the UI review.',
  path: '/fixture/app',
  branch: 'main',
  createdAt: now - 400000,
  state,
  result,
})
tasks.set('qa-repo-1', [
  sampleTask('qa-repo-1', 'sample-running', 'Update the invitation screen', 'running', null),
])
tasks.set('qa-repo-2', [
  sampleTask('qa-repo-2', 'sample-done', 'Fix the feeding timer', 'completed', 'Sample result.'),
])
const firstRepository = projects[0].repositories[0].id
tasks.set(firstRepository, [
  {
    ...sampleTask(firstRepository, 'plan-running', 'Add a daily streak counter', 'running', null),
    prompt: 'Show how many days in a row the player has finished the daily puzzle.',
  },
  {
    ...sampleTask(
      firstRepository,
      'plan-failed',
      'Fix hint count after undo',
      'failed',
      'The hint total resets after Undo.',
    ),
    prompt: 'Hints used should not reset when a move is undone.',
  },
  {
    ...sampleTask(firstRepository, 'plan-queued', 'Share a finished puzzle', 'queued', null),
    prompt: 'Let players share a result card after completing a puzzle.',
  },
  {
    ...sampleTask(
      firstRepository,
      'plan-done',
      'Redesign the difficulty picker',
      'completed',
      'Picker updated.',
    ),
    prompt: 'Make the difficulty picker easier to scan.',
  },
])
const catalog = (id) => ({
  warnings: [],
  flows: [
    {
      id: 'onboarding',
      title: id.endsWith('0')
        ? 'Complete onboarding'
        : id.endsWith('1')
          ? 'Add a pet'
          : 'Record a feeding',
      goal: 'A documented example journey for reviewing the workflow UI.',
      status: 'discovered',
      platform: 'Native iOS phone',
      sourceCommit: head,
      updatedAt: new Date(now - 300000).toISOString(),
      preconditions: ['Install the deterministic fixture build.', 'Reset sample data.'],
      steps: [
        { action: 'Open the app', expected: 'The welcome screen is shown.' },
        { action: 'Complete the form', expected: 'The record is saved.' },
      ],
      notes: 'UI review fixture. Documentation is illustrative; no native verification is claimed.',
      recording: null,
      maestro: { files: [files[0]] },
    },
    ...(id.endsWith('0')
      ? [
          {
            id: 'save-progress',
            title: 'Save and restore progress',
            goal: 'Save work and return to it after relaunch.',
            status: 'discovered',
            platform: 'Native iOS phone',
            sourceCommit: head,
            updatedAt: new Date(now - 240000).toISOString(),
            preconditions: ['Use the sample account.'],
            steps: [
              { action: 'Save progress', expected: 'A saved indicator appears.' },
              { action: 'Relaunch the fixture app', expected: 'The last saved state returns.' },
            ],
            notes: 'UI preview only.',
            recording: {
              file: '.inlark/flows/videos/player-fixture.mp4',
              capturedAt: new Date(now).toISOString(),
            },
            maestro: { files: [files[1]] },
          },
          {
            id: 'offline-recovery',
            title: 'Recover from interrupted save',
            goal: 'Find the user-visible recovery behavior.',
            status: 'discovered',
            platform: 'Native iOS phone',
            sourceCommit: head,
            updatedAt: new Date(now - 200000).toISOString(),
            preconditions: [],
            steps: [
              { action: 'Interrupt the save', expected: 'The app offers a useful recovery path.' },
            ],
            notes: 'No Maestro test is linked to this sample journey yet.',
            recording: null,
            maestro: null,
          },
        ]
      : []),
  ],
  explorations: id.endsWith('0')
    ? [
        {
          id: 'exploration-fixture',
          title: 'Interrupted save exploration',
          charter: 'Probe state recovery with deterministic fixtures.',
          status: 'blocked',
          platform: 'Native iOS phone',
          sourceCommit: head,
          updatedAt: new Date(now - 90000).toISOString(),
          flowIds: ['offline-recovery'],
          summary: 'Sample blocked session. No native experiment was executed.',
          cases: [
            { title: 'Offline retry', outcome: 'blocked', notes: 'Fixture device unavailable.' },
          ],
          findings: [],
          recording: null,
        },
      ]
    : [],
})
const checkouts = new Map()
const change = (path) => ({
  path,
  oldPath: null,
  relatedPaths: [],
  index: null,
  worktree: 'modified',
})
function checkout(id) {
  if (!checkouts.has(id))
    checkouts.set(id, {
      path: '/fixture/app',
      branch: 'main',
      head,
      indexVersion: 'fixture',
      worktreeVersion: 'fixture',
      branches: ['main'],
      upstream: 'origin/main',
      ahead: 0,
      behind: 0,
      changes: id === 'qa-repo-2' ? [change('src/feeding-timer.ts')] : [],
      operation: null,
      author: { name: 'Fixture user', email: 'fixture@example.test' },
      lastCommit: 'Review UI',
      requiresSigning: false,
    })
  return checkouts.get(id)
}
function update(id, values) {
  const next = { ...checkout(id), ...values, indexVersion: String(Math.random()) }
  checkouts.set(id, next)
  return { ...next }
}
const reviewParams = new URLSearchParams(location.search)
let fixtureAppInstalled = reviewParams.get('testApp') !== 'missing'
const fixtureDevices =
  reviewParams.get('devices') === 'empty'
    ? []
    : [
        { id: 'FIXTURE-IOS', name: 'iPhone simulator (fixture)', platform: 'ios' },
        { id: 'FIXTURE-ANDROID', name: 'Android emulator (fixture)', platform: 'android' },
        { id: 'inlark-headless-36', name: 'Headless Android · API 36', platform: 'android' },
      ]
function maestroEnvironment() {
  return {
    installed: true,
    devicePlatforms: ['ios', 'android'],
    devices: [...fixtureDevices],
    scripts: files.map((file, index) => ({
      file,
      name: index ? 'Save and restore progress' : 'Complete onboarding',
      appId: 'fixture.app',
    })),
    error: null,
  }
}
async function invoke(command, args = {}) {
  const id = args.repositoryId
  switch (command) {
    case 'repository_local_status':
      return { ...checkout(id) }
    case 'repository_diff':
      return {
        path: args.path,
        staged: args.staged,
        patch: '@@ -1 +1 @@\n-sample before\n+sample after\n',
        binary: false,
        truncated: false,
      }
    case 'repository_stage':
      return update(id, {
        changes: checkout(id).changes.map((file) => ({
          ...file,
          index: args.staged ? 'modified' : null,
          worktree: args.staged ? null : 'modified',
        })),
      })
    case 'repository_create_branch':
      return update(id, { branch: args.name, upstream: null, ahead: null })
    case 'repository_commit':
      return update(id, { changes: [], ahead: 1, head: 'b'.repeat(40), lastCommit: 'Sample fix' })
    case 'repository_push':
      return update(id, { upstream: `origin/${checkout(id).branch}`, ahead: 0 })
    case 'repository_create_pull_request':
      return {
        state: 'created',
        pullRequest: { number: 7, title: args.draft.title, url: 'https://example.test/pull/7' },
      }
    case 'repository_check_runs':
      return histories.get(id) ?? []
    case 'repository_tasks':
      return tasks.get(id) ?? []
    case 'repository_check_environment':
      return {
        configuration: {
          dockerfile: '.inlark/Dockerfile.tests',
          timeoutSeconds: 900,
          allowNetwork: true,
          profiles,
        },
        dockerAvailable: true,
        dockerfileExists: true,
        features: [{ id: 'save', name: 'Save progress', unit: ['save'], e2e: [], screens: [] }],
        qaReports: [
          {
            id: `security-${id}`,
            provider: 'cloudflare-security',
            title: 'Sample source review',
            status: 'incomplete',
            summary:
              'Illustrative lead awaiting independent validation. No completed audit is claimed.',
            branch: 'main',
            sourceCommit: head,
            updatedAt: new Date(now - 120000).toISOString(),
            runtime: 'Fixture source inspection',
            checks: null,
            findings: id.endsWith('1')
              ? [
                  {
                    id: 'boundary',
                    title: 'Validate the invitation boundary',
                    detail: 'Illustrative security lead. Validation has not been performed.',
                    verdict: 'needs_validation',
                    severity: null,
                  },
                ]
              : [],
          },
        ],
      }
    case 'repository_flows':
      return catalog(id)
    case 'repository_probe_plan':
      return {
        appId: 'com.example.sample',
        startScreen: '#home',
        screens: [['#home', 'Home']],
        setups: ['.maestro/subflows/skip-onboarding.yaml'],
        probes: [
          {
            file: '00',
            title: 'Launch and relaunch',
            steps: ['Launch a fresh install, permissions denied', 'Close and reopen the app'],
          },
          {
            file: '01',
            title: 'Probe Settings',
            steps: [
              'Launch a fresh install, permissions denied',
              'Tap “btn-settings”',
              'Confirm the screen is shown',
              'Rotate, rotate back, then go back',
            ],
          },
        ],
        skipped: [{ screen: 'Import', reason: 'No safe tap path.' }],
      }
    case 'repository_screen_scan':
      return screenScan(id)
    case 'repository_screens':
      return { screens: [], warnings: [] }
    case 'repository_maestro_environment':
      return maestroEnvironment()
    case 'repository_maestro_apps':
      return {
        apps: [{ appId: 'com.barkontrack.dokudoku', installed: fixtureAppInstalled }],
        uncheckedFiles: [],
      }
    case 'repository_maestro_install_app':
      args.onOutput?.receive?.('Sample APK install output. UI fixture only.\n')
      fixtureAppInstalled = true
      return { apps: [{ appId: 'com.barkontrack.dokudoku', installed: true }], uncheckedFiles: [] }
    case 'repository_maestro_create_device': {
      const emit = args.onOutput?.receive
      emit?.('Preparing sample runtime…\n')
      await new Promise((resolve) => setTimeout(resolve, 1000))
      const failed = reviewParams.get('deviceSetup') === 'fail'
      emit?.(failed ? 'Required sample runtime is not installed.\n' : 'Started sample simulator.\n')
      const deviceId = `FIXTURE-NEW-${args.request.platform}`
      if (!failed && !fixtureDevices.some((device) => device.id === deviceId))
        fixtureDevices.push({
          id: deviceId,
          name: `${args.request.platform === 'ios' ? 'iPhone' : 'Pixel'} test device (fixture)`,
          platform: args.request.platform,
        })
      return {
        environment: maestroEnvironment(),
        deviceId: failed ? null : deviceId,
        error: failed
          ? 'The test device could not start. Check the setup output below for the required runtime or SDK.'
          : null,
      }
    }
    case 'repository_qa_evidence':
      return args.index === 0 ? playerFixture : capture
    case 'repository_flow_video':
      return playerFixture
    case 'repository_screen_image':
      return capture
    case 'repository_maestro_start': {
      const run = makeRun(
        id,
        `fixture-run-${Date.now()}`,
        { ...profiles[2], id: `maestro-${Date.now()}`, name: 'Maestro', kind: 'e2e' },
        'running',
        [],
        {
          startedAt: Date.now(),
          finishedAt: null,
          exitCode: null,
          maestro: {
            ...args.request,
            platform: args.request.deviceId.includes('ANDROID') ? 'android' : 'ios',
            phase: args.request.deviceId.includes('ANDROID') ? 'building' : 'testing',
            artifacts: [],
          },
          message: 'Simulated UI run. No local device is controlled.',
        },
      )
      histories.get(id).unshift(run)
      return run
    }
    case 'repository_check_start': {
      const run = makeRun(
        id,
        `fixture-check-${Date.now()}`,
        profiles.find((profile) => profile.id === args.profileId),
        'running',
        [],
        { startedAt: Date.now(), finishedAt: null, exitCode: null },
      )
      histories.get(id).unshift(run)
      return run
    }
    case 'repository_check_cancel': {
      const run = histories.get(id).find((run) => run.id === args.runId)
      run.state = 'cancelled'
      run.finishedAt = Date.now()
      return
    }
    case 'repository_task_create': {
      const task = {
        ...args.draft,
        id: `fixture-task-${Date.now()}`,
        repositoryId: id,
        path: '/fixture/app',
        branch: 'main',
        createdAt: Date.now(),
        state: 'queued',
        result: null,
        entries: [],
      }
      tasks.get(id).unshift(task)
      return task
    }
    case 'repository_task_start': {
      const task = tasks.get(id).find((task) => task.id === args.taskId)
      task.state = 'running'
      task.entries = [
        {
          id: 'fixture-start',
          role: 'activity',
          text: 'Simulated task for UI review',
          state: 'in_progress',
          createdAt: Date.now(),
        },
      ]
      setTimeout(() => {
        task.state = 'completed'
        task.result = 'Sample fix. Nothing real was changed.'
        task.entries = [
          { id: 'fixture-end', role: 'assistant', text: task.result, createdAt: Date.now() },
        ]
        update(id, { changes: [change('src/save-progress.ts')] })
      }, 6000)
      return
    }
    case 'repository_dependencies_saved':
      return {
        checkedAt: now,
        manifests: 1,
        dependencies: [
          ['react', '19.0.0', '19.1.0'],
          ['vite', '7.0.0', '7.0.0'],
          ['zod', '3.25.0', '4.1.0'],
        ].map(([name, declared, latest]) => ({
          manifest: 'package.json',
          section: 'dependencies',
          name,
          declared,
          latest,
          problem: null,
        })),
      }
    case 'repository_choose_folder':
      return null
    case 'revenuecat_connected':
      return true
    case 'revenuecat_projects':
      return {
        items: projects.map((project, index) => ({ id: `rev-${index}`, name: project.name })),
        nextCursor: null,
      }
    case 'revenuecat_overview':
      return {
        currency: 'USD',
        metrics: [
          {
            id: 'mrr',
            name: 'Monthly recurring revenue',
            description: 'Fixture monthly run rate',
            unit: '$',
            period: 'P28D',
            value: 12,
          },
          {
            id: 'revenue',
            name: 'Revenue',
            description: 'Fixture last 28 days',
            unit: '$',
            period: 'P28D',
            value: 14,
          },
          {
            id: 'active_subscriptions',
            name: 'Active subscriptions',
            description: 'Fixture count',
            unit: '#',
            period: 'P0D',
            value: 12,
          },
        ],
      }
    case 'revenuecat_apps':
    case 'revenuecat_products':
    case 'revenuecat_customers':
      return { items: [], nextCursor: null }
    default:
      throw new Error('This operation is unavailable in the isolated UI fixture.')
  }
}
const services = createRepositoryServices(invoke, true, undefined, (receive) => ({ receive }))
const revenueServices = createRevenueCatServices(invoke, true)
const cache = new RevenueCache({
  read: async () => null,
  write: async () => {},
  remove: async () => {},
})
function Preview() {
  const params = new URLSearchParams(location.search)
  const [view, setView] = useState(params.get('view') || 'attention')
  const [active, setActive] = useState(null)
  const [collapsed, setCollapsed] = useState(false)
  const [theme, setTheme] = useState(params.get('theme') || 'dark')
  const settings = useRef(null)
  document.documentElement.dataset.theme = theme
  function select(location) {
    setActive(location)
    setView('overview')
  }
  return (
    <TooltipProvider>
      <RevenueCatProvider services={revenueServices} cache={cache}>
        <RepositoryProvider services={services}>
          <main
            style={{
              height: '100dvh',
              display: 'flex',
              flexDirection: 'column',
              background: 'var(--background)',
            }}
          >
            <div
              style={{
                height: 28,
                display: 'flex',
                alignItems: 'center',
                gap: 18,
                padding: '0 15px',
                color: 'var(--muted)',
                background: 'var(--raised)',
                fontSize: 10,
                flexShrink: 0,
              }}
            >
              UI review · sample data · simulated runs
              <button
                type="button"
                onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
                style={{ marginLeft: 'auto', cursor: 'pointer', textDecoration: 'underline' }}
              >
                Switch theme
              </button>
            </div>
            <div
              style={{
                minHeight: 0,
                flex: 1,
                display: 'grid',
                gridTemplateColumns: collapsed ? '48px minmax(0,1fr)' : '230px minmax(0,1fr)',
                gap: 4,
                padding: '6px 6px 6px 0',
              }}
            >
              <div className="flex min-h-0">
                <ModuleRail
                  active="code"
                  gmail
                  disabled={false}
                  collapsed={collapsed}
                  select={() => {}}
                  toggle={() => setCollapsed(!collapsed)}
                  settings={() => {}}
                  settingsTrigger={settings}
                />
                {!collapsed && (
                  <WorkspaceSidebar className="flex-1">
                    <div className="flex h-11 items-center px-2 text-sm font-semibold">Code</div>
                    <CodeSidebar
                      projects={projects}
                      active={active}
                      select={select}
                      manage={() => {}}
                      disabled={false}
                      loading={false}
                      error={false}
                      retry={() => {}}
                      landingView={view}
                      changeView={(value) => {
                        setActive(null)
                        setView(value)
                      }}
                    />
                    <SidebarFooter>
                      <span className="px-2 text-[10px] text-muted">Isolated review workspace</span>
                    </SidebarFooter>
                  </WorkspaceSidebar>
                )}
              </div>
              <div className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-border-strong">
                <CodeLanding
                  accountId="qa-hub-review"
                  projects={projects}
                  active={active}
                  select={select}
                  manage={() => {}}
                  loading={false}
                  error={false}
                  retry={() => {}}
                  view={view}
                  settings={() => {}}
                />
              </div>
            </div>
          </main>
        </RepositoryProvider>
      </RevenueCatProvider>
    </TooltipProvider>
  )
}
createRoot(document.getElementById('root')).render(<Preview />)
