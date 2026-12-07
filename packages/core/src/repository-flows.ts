export interface FlowRecording {
  file: string
  capturedAt: string
}

export interface ApplicationFlow {
  id: string
  title: string
  goal: string
  status: 'discovered' | 'verified' | 'blocked'
  platform: string
  sourceCommit: string
  updatedAt: string
  preconditions: string[]
  steps: { action: string; expected: string }[]
  notes: string
  recording: FlowRecording | null
  maestro?: { files: string[] } | null
}

export interface ExploratorySession {
  id: string
  title: string
  charter: string
  status: 'completed' | 'blocked'
  platform: string
  sourceCommit: string
  updatedAt: string
  flowIds: string[]
  summary: string
  cases: { title: string; outcome: 'passed' | 'failed' | 'blocked'; notes: string }[]
  findings: {
    id: string
    title: string
    severity: 'critical' | 'high' | 'medium' | 'low'
    reproducibility: 'reproduced' | 'intermittent' | 'unconfirmed'
    steps: string[]
    expected: string
    actual: string
    evidence?: QaEvidence[]
  }[]
  recording: FlowRecording | null
}

export interface RepositoryFlows {
  flows: ApplicationFlow[]
  explorations: ExploratorySession[]
  warnings: string[]
}
import type { QaEvidence } from './repository-qa'
