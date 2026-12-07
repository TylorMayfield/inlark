import type { QaReport, RepositoryTaskDraft } from '@inlark/core'
import { Select } from '@inlark/ui'
import { ShieldCheck, Terminal } from '@inlark/ui/icons'
import { repositoryButton } from '../presentation'
import { stringPreference, useRepositoryPreference } from '../useRepositoryPreference'
import { reportDigest } from './qa-model'
import { securityAuditTask, setupQaTask } from './qa-tasks'

export function QaReportDetail({
  repositoryId,
  reports,
  provider,
  branch,
  head,
  prepareTask,
}: {
  repositoryId: string
  reports: QaReport[]
  provider: QaReport['provider']
  branch: string | null
  head: string | null
  prepareTask: (draft: RepositoryTaskDraft) => void
}) {
  const [selectedId, setSelectedId] = useRepositoryPreference(
    repositoryId,
    `qa-report-${provider}`,
    '',
    stringPreference,
  )
  const rows = reports
    .filter((report) => report.provider === provider)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
  const selected =
    rows.find((report) => report.id === selectedId) ??
    rows.find((report) => report.branch === branch) ??
    rows[0]
  const security = provider === 'cloudflare-security'
  const title = security ? 'Cloudflare security audit' : 'Maestro device tests'
  const task = security ? securityAuditTask : setupQaTask
  const Icon = security ? ShieldCheck : Terminal
  return (
    <section className="qa-report-workspace" aria-label={title}>
      {selected ? (
        <>
          <div className="qa-report-toolbar">
            <Select
              aria-label="QA report history"
              value={selected.id}
              options={rows.map((report) => ({
                value: report.id,
                label: `${new Date(report.updatedAt).toLocaleString()} · ${report.branch ?? 'Branch not recorded'}`,
              }))}
              onValueChange={setSelectedId}
            />
            <button type="button" className={repositoryButton} onClick={() => prepareTask(task())}>
              {security ? 'New audit' : 'Set up flows'}
            </button>
          </div>
          <article className="qa-report-body">
            <div className="qa-report-meta">
              <span data-state={selected.status}>{selected.status}</span>
              <span>{selected.runtime}</span>
              <span>
                {selected.branch ?? 'Branch not recorded'} ·{' '}
                {selected.sourceCommit?.slice(0, 8) ?? 'Revision not recorded'}
              </span>
            </div>
            {(selected.branch !== branch ||
              (selected.sourceCommit && head && selected.sourceCommit !== head)) && (
              <p className="qa-inline-note">
                This evidence is from a different branch or revision.
              </p>
            )}
            <h3>{selected.title}</h3>
            <p className="qa-report-summary">{reportDigest(selected)}</p>
            {security && (
              <p className="qa-help">
                Only confirmed records are verified vulnerabilities. Unresolved leads and incomplete
                coverage remain visible.
              </p>
            )}
            <h4>
              Findings <span>{selected.findings.length}</span>
            </h4>
            {selected.findings.length ? (
              selected.findings.map((finding) => (
                <details className="qa-report-finding" key={finding.id}>
                  <summary>
                    <strong>{finding.title}</strong>
                    <span className="qa-verdict" data-verdict={finding.verdict}>
                      {finding.verdict.replaceAll('_', ' ')}
                    </span>
                    {finding.severity && (
                      <span className="qa-severity" data-severity={finding.severity}>
                        {finding.severity}
                      </span>
                    )}
                  </summary>
                  <p>{finding.detail}</p>
                </details>
              ))
            ) : (
              <p className="qa-help">
                No findings were recorded. Use the summary and run status to distinguish a completed
                scan from blocked or incomplete work.
              </p>
            )}
          </article>
        </>
      ) : (
        <div className="checks-empty qa-report-empty">
          <Icon size={30} strokeWidth={1.4} aria-hidden />
          <h3>
            {security ? 'Security review, with evidence' : 'Test the app people actually use'}
          </h3>
          <p>
            {security
              ? 'Run Cloudflare’s security-audit workflow with Codex. Its verified findings, unresolved leads, and coverage gaps will appear here.'
              : 'Use Maestro flows for native app behavior. Setup records the device, commands, real outcomes, and any runtime blockers.'}
          </p>
          <button type="button" className={repositoryButton} onClick={() => prepareTask(task())}>
            {security ? 'Prepare security audit' : 'Prepare Maestro testing'}
          </button>
        </div>
      )}
    </section>
  )
}
