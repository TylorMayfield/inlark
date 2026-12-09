export type CheckKind = 'unit' | 'e2e' | 'diagnostic' | 'custom'
export type CheckState =
  | 'preparing'
  | 'building'
  | 'running'
  | 'cancelling'
  | 'passed'
  | 'failed'
  | 'cancelled'
  | 'interrupted'
export interface CheckProfile {
  id: string
  name: string
  kind: CheckKind
  command: string
  directory: string
  reportPath: string
  coveragePath: string
}
export interface CheckConfiguration {
  dockerfile: string
  timeoutSeconds: number
  allowNetwork: boolean
  profiles: CheckProfile[]
}
export interface CheckEnvironment {
  qaReports?: import('./repository-qa').QaReport[]
  qaReportError?: string | null
  configuration: CheckConfiguration
  dockerAvailable: boolean
  dockerfileExists: boolean
  features: FeatureTestMapping[]
  featureError?: string | null
}
export interface TestCaseResult {
  name: string
  file: string
  suite: string
  state: 'passed' | 'failed' | 'skipped'
  durationMs: number | null
  message: string | null
}
export interface CoverageMetric {
  total: number
  covered: number
  pct: number
}
export interface FileCoverage {
  file: string
  lines: CoverageMetric
  statements: CoverageMetric
  functions: CoverageMetric
  branches: CoverageMetric
}
export interface CheckCoverage {
  total: FileCoverage
  files: FileCoverage[]
}
export interface FeatureTestMapping {
  id: string
  name: string
  unit: string[]
  e2e: string[]
  screens: string[]
}
export interface CheckRun {
  maestro?: {
    flowId: string | null
    files: string[]
    deviceId: string
    platform?: 'ios' | 'android' | null
    phase?: 'preparing' | 'building' | 'installing' | 'testing' | null
    probe?: boolean
    artifacts: import('./repository-qa').QaEvidence[]
  } | null
  partial?: boolean
  id: string
  repositoryId: string
  profile: CheckProfile
  branch: string | null
  commit: string | null
  state: CheckState
  startedAt: number
  finishedAt: number | null
  exitCode: number | null
  log: string
  message: string | null
  tests: TestCaseResult[]
  coverage: CheckCoverage | null
}
export interface RepositoryScreen {
  id: string
  title: string
  route: string
  file: string
  width: number
  height: number
  theme: string
  deviceType?: 'desktop' | 'phone' | 'ipad' | 'tablet' | null
  capturedAt: string
  features: string[]
}
export interface RepositoryScreens {
  screens: RepositoryScreen[]
  warnings: string[]
}

export interface ScannedLocation {
  file: string
  line: number
}
export interface ScannedControl extends ScannedLocation {
  kind: 'button' | 'input'
  label: string
  testId: string | null
  identified: boolean
  risky: boolean
}
export interface ScannedScreen extends ScannedLocation {
  id: string
  app: string
  framework: string
  name: string
  route: string
  group: string
  presentation: 'screen' | 'tab' | 'drawer' | 'modal'
  params: string[]
  linksIn: string[]
  linksOut: (ScannedLocation & { target: string; screenId: string | null })[]
  controls: ScannedControl[]
  tests: string[]
  captures: string[]
  entry: boolean
  resolved: boolean
}
export interface ScreenScanProblem extends ScannedLocation {
  id: string
  title: string
  detail: string
  screenId: string | null
}
export interface ScreenScan {
  scannedAt: number
  screens: ScannedScreen[]
  problems: ScreenScanProblem[]
  computedLinks: number
  notes: string[]
}

export interface ProbeOptions {
  setup: string | null
  startScreen: string | null
}
export interface ProbeRequest extends ProbeOptions {
  deviceId: string
  timeoutSeconds: number
  offline: boolean
}
export interface ProbePlan {
  appId: string
  startScreen: string | null
  screens: [id: string, name: string][]
  setups: string[]
  probes: { file: string; title: string; steps: string[] }[]
  skipped: { screen: string; reason: string }[]
}

export interface MaestroEnvironment {
  installed: boolean
  devices: { id: string; name: string; platform: 'ios' | 'android' }[]
  scripts: { file: string; name: string; appId: string | null }[]
  error: string | null
  devicePlatforms?: ('ios' | 'android')[]
}

export interface MaestroDeviceRequest {
  platform: 'ios' | 'android'
  osVersion: string | null
}

export interface MaestroDeviceOutcome {
  environment: MaestroEnvironment
  deviceId: string | null
  error: string | null
}

export interface MaestroAppRequest {
  files: string[]
  deviceId: string
}

export interface MaestroAppStatus {
  apps: { appId: string; installed: boolean }[]
  uncheckedFiles: string[]
}
