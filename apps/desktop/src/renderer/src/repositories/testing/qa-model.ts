import type { CheckRun, QaReport } from '@inlark/core'
import { checkActive } from './model'

export type QaView =
  | 'overview'
  | 'react-doctor'
  | 'expo-doctor'
  | 'checks'
  | 'maestro'
  | 'security'
  | 'flows'
  | 'exploratory'
  | 'screens'
export const qaViewPreference = (value: unknown): value is QaView =>
  typeof value === 'string' &&
  [
    'overview',
    'react-doctor',
    'expo-doctor',
    'checks',
    'maestro',
    'security',
    'flows',
    'exploratory',
    'screens',
  ].includes(value)

export function latestCheck(runs: CheckRun[], profileId: string, branch: string | null) {
  return runs
    .filter((run) => run.profile.id === profileId && run.branch === branch)
    .sort((a, b) => b.startedAt - a.startedAt)[0]
}

export function latestQaReport(
  reports: QaReport[],
  provider: QaReport['provider'],
  branch: string | null,
) {
  return reports
    .filter((report) => report.provider === provider && report.branch === branch)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0]
}

export function scanDigest(run: CheckRun | undefined) {
  if (!run) return 'No run recorded on this branch.'
  if (checkActive(run.state)) return 'Scan in progress. The final report is not available yet.'
  if (run.message) return (run.partial ? 'Partial report. ' : '') + run.message
  if (run.state === 'failed' && run.exitCode == null)
    return 'The scan could not start. Open its report to resolve the blocker.'
  const failed = run.tests.filter((test) => test.state === 'failed').length
  const details = run.tests.length
    ? `${failed} ${run.profile.kind === 'diagnostic' ? 'findings' : 'tests'} marked failed across ${run.tests.length} reported results.`
    : 'No structured findings were captured. Review the recorded output.'
  return (run.partial ? 'Partial report. ' : '') + details
}

export function reportDigest(report: QaReport | undefined) {
  if (!report) return 'No report recorded on this branch.'
  if (report.provider === 'cloudflare-security') {
    const count = (verdict: string) =>
      report.findings.filter((finding) => finding.verdict === verdict).length
    return `${count('confirmed')} confirmed · ${count('needs_validation')} need validation · ${count('rejected')} rejected. ${report.summary}`
  }
  return report.checks
    ? `${report.checks.passed} passed · ${report.checks.failed} failed · ${report.checks.skipped} skipped. ${report.summary}`
    : report.summary
}

export function checkNeedsAttention(run: CheckRun) {
  return (
    run.state === 'failed' ||
    run.state === 'interrupted' ||
    run.partial === true ||
    run.tests.some((test) => test.state === 'failed')
  )
}

export function reportNeedsAttention(report: QaReport | undefined) {
  return (
    !!report &&
    (report.status !== 'completed' ||
      !!report.checks?.failed ||
      report.findings.some((finding) =>
        ['confirmed', 'needs_validation', 'observed'].includes(finding.verdict),
      ))
  )
}
