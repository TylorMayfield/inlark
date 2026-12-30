import { Button, Notice } from '@inlark/ui'
import { TestTube } from '@inlark/ui/icons'
import { useId, useState } from 'react'
import { jiraError, jiraHealth } from '../jira/model'
import { useProjects, useZephyrKey } from './runtime'
import { ZephyrDisconnect, ZephyrKeyForm } from './ZephyrConnect'
import '../jira/jira.css'
import './zephyr.css'

const tones = {
  ready: ['bg-success/10 text-success', 'bg-success'],
  problem: ['bg-danger/10 text-danger', 'bg-danger'],
  neutral: ['bg-raised text-muted', 'bg-faint'],
} as const

/** Zephyr in Settings → Integrations, below the Jira connection it builds on. */
export function ZephyrSettings() {
  const id = useId()
  const { key, account, opening, ready } = useZephyrKey()
  // Loading the projects is also what shows whether the saved key still works.
  const projects = useProjects(ready)
  const [editing, setEditing] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const failure = key.error ?? (ready ? projects.error : null)
  const elsewhere = !!account && !!key.data && !opening && !ready
  const health = elsewhere
    ? ({ tone: 'problem', label: 'Needs a new key' } as const)
    : jiraHealth(ready, failure, key.isPending || opening || (!!ready && projects.isPending))
  const [pill, dot] = tones[health.tone]
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="overflow-hidden rounded-lg border border-border-strong bg-surface/40"
    >
      <header className="flex items-start gap-3 px-5 pt-5 pb-4">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-border-strong bg-raised text-secondary">
          <TestTube size={18} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h3 id={`${id}-title`} className="text-[13px] font-semibold text-strong">
            Zephyr
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Run your tests and record results in the Zephyr tab. It has its own key, separate from
            Jira’s.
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
        {key.data && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <p className="min-w-0 flex-1 truncate text-xs font-medium text-strong">
              {key.data.site}
            </p>
            {!editing && (
              <div className="flex gap-2">
                <Button variant="ghost" onClick={() => setLeaving(true)}>
                  Disconnect
                </Button>
                {account && <Button onClick={() => setEditing(true)}>Replace key</Button>}
              </div>
            )}
          </div>
        )}
        {elsewhere && !editing && (
          <Notice className="mt-3">
            {`This key only works for ${key.data!.site}, and Jira is connected to ${account.site}.`}
          </Notice>
        )}
        {failure && !editing && (
          <Notice
            className={key.data ? 'mt-3' : undefined}
            action={
              jiraError(failure).kind === 'signIn'
                ? undefined
                : {
                    label: 'Try again',
                    run: () => void (key.error ? key.refetch() : projects.refetch()),
                  }
            }
          >
            {jiraError(failure).message}
          </Notice>
        )}
        {!account && !key.isPending && !key.error && (
          <p className={`text-xs text-muted ${key.data ? 'mt-3' : ''}`}>
            Connect Jira above first. Zephyr needs it to know which tests are yours.
          </p>
        )}
        {account && !key.data && !key.isPending && !editing && (
          <Button
            variant="primary"
            className={failure ? 'mt-3' : undefined}
            onClick={() => setEditing(true)}
          >
            Add Zephyr key
          </Button>
        )}
        {editing && account && (
          <ZephyrKeyForm
            className={`jira-settings-form ${key.data ? 'mt-4' : ''}`}
            account={account}
            cancel={() => setEditing(false)}
          />
        )}
      </div>
      <ZephyrDisconnect open={leaving} onOpenChange={setLeaving} />
    </section>
  )
}
