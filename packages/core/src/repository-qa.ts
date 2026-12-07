export interface QaEvidence {
  kind: 'image' | 'video'
  file: string
  caption: string
}

export interface QaFinding {
  id: string
  title: string
  detail: string
  verdict: 'confirmed' | 'needs_validation' | 'rejected' | 'observed'
  severity: 'critical' | 'high' | 'medium' | 'low' | 'informational' | null
  evidence?: QaEvidence[]
}

/** Repository-owned evidence from device tests and Cloudflare's security-audit skill. */
export interface QaReport {
  id: string
  provider: 'maestro' | 'cloudflare-security'
  title: string
  status: 'completed' | 'blocked' | 'incomplete'
  summary: string
  branch: string | null
  sourceCommit: string | null
  updatedAt: string
  runtime: string
  checks: { passed: number; failed: number; skipped: number } | null
  findings: QaFinding[]
}
