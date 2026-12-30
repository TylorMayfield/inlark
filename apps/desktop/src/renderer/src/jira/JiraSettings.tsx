import { Button, Notice } from '@inlark/ui'
import { Ticket } from '@inlark/ui/icons'
import { useId, useState } from 'react'
import { JiraConnectForm } from './JiraConnect'
import { JiraDisconnect } from './JiraDisconnect'
import { JiraAlertSettings } from './JiraAlerts'
import { JiraRefreshSettings } from './JiraRefresh'
import { jiraError, jiraHealth } from './model'
import { useTickets } from './queries'
import { useJiraAccount } from './runtime'
import './jira.css'

const tones = {
  ready: ['bg-success/10 text-success', 'bg-success'],
  problem: ['bg-danger/10 text-danger', 'bg-danger'],
  neutral: ['bg-raised text-muted', 'bg-faint'],
} as const

/** Jira in Settings → Integrations: add, replace, or remove the API key. */
export function JiraSettings() {
  const id = useId()
  const { data: account, error, isPending, refetch } = useJiraAccount()
  // Loading the person's own list is also what shows whether the saved key still works.
  const tickets = useTickets({ view: 'mine' }, !!account)
  const [editing, setEditing] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const failure = error ?? (account ? tickets.error : null)
  const health = jiraHealth(account, failure, isPending || (!!account && tickets.isPending))
  const [pill, dot] = tones[health.tone]
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="overflow-hidden rounded-lg border border-border-strong bg-surface/40"
    >
      <header className="flex items-start gap-3 px-5 pt-5 pb-4">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-border-strong bg-raised text-secondary">
          <Ticket size={18} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h3 id={`${id}-title`} className="text-[13px] font-semibold text-strong">
            Jira
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Follow, search, and update your tickets in the Jira tab.
          </p>
        </div>
        <span
          role="status"
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${pill}`}
        >
          <span aria-hidden className={`size-1.5 rounded-full ${dot}`} />
          {health.label}
        </span>
      </header>
      <div className="border-t border-border px-5 py-4">
        {account && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium text-strong">{account.site}</p>
              <p className="mt-0.5 truncate text-[11px] text-muted">
                {account.name} · {account.email}
              </p>
            </div>
            {!editing && (
              <div className="flex gap-2">
                <Button variant="ghost" onClick={() => setLeaving(true)}>
                  Disconnect
                </Button>
                <Button onClick={() => setEditing(true)}>Replace key</Button>
              </div>
            )}
          </div>
        )}
        {failure && !editing && (
          <Notice
            className={account ? 'mt-3' : undefined}
            action={
              jiraError(failure).kind === 'signIn'
                ? undefined
                : { label: 'Try again', run: () => void (error ? refetch() : tickets.refetch()) }
            }
          >
            {jiraError(failure).message}
          </Notice>
        )}
        {!account && !isPending && !editing && (
          <Button
            variant="primary"
            className={failure ? 'mt-3' : undefined}
            onClick={() => setEditing(true)}
          >
            Add API key
          </Button>
        )}
        {editing && (
          <JiraConnectForm
            className={`jira-settings-form ${account ? 'mt-4' : ''}`}
            previous={account ?? undefined}
            cancel={() => setEditing(false)}
          />
        )}
      </div>
      {account && <JiraRefreshSettings />}
      {account && <JiraAlertSettings />}
      {account && <JiraDisconnect account={account} open={leaving} onOpenChange={setLeaving} />}
    </section>
  )
}
