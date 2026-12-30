import { Avatar, Button, IconButton, Notice } from '@inlark/ui'
import { ArrowLeft, ExternalLink, PencilEdit, Play, UserRound } from '@inlark/ui/icons'
import { useState } from 'react'
import type { JiraAccount } from '../jira/contracts'
import { jiraError } from '../jira/model'
import { LoadingState } from '../LoadingStates'
import { shortDate } from '../mail-date'
import { readCaseDraft } from './CaseEditor'
import type { ZephyrCase, ZephyrCaseDetail } from './contracts'
import { OutcomeMark } from './OutcomeMark'
import { useCase, useZephyr } from './runtime'
import { LinkedTickets, Text } from './TestView'
import { ZephyrPictures, ZephyrText } from './ZephyrText'

/** A test case as it is written, with the runs it had. Results are recorded in a run. */
export function CaseView({
  id,
  preview,
  folder,
  account,
  close,
  openRun,
  openCase,
  openTicket,
}: {
  id: string
  /** What the list already knows, shown while the rest loads. */
  preview?: ZephyrCase
  folder?: string
  account: JiraAccount
  close: () => void
  openRun: (id: string) => void
  openCase: (key: string) => void
  openTicket: (key: string) => void
}) {
  const { services, setEditing, setForm } = useZephyr()
  const { data: detail, error, refetch } = useCase(account, id)
  const [problem, setProblem] = useState('')
  const item = detail ?? preview
  const browser = (url: string) =>
    void services.open(url).catch(() => setProblem('Could not open this in your browser.'))
  return (
    <article className="jira-ticket" aria-label={`Test case ${id}`}>
      <header className="jira-ticket-bar">
        <IconButton label="Close test case (Esc)" className="jira-back" onClick={close}>
          <ArrowLeft size={16} aria-hidden />
        </IconButton>
        <span className="jira-key">{id}</span>
        {folder && (
          <span className="truncate text-faint" title={folder}>
            {folder}
          </span>
        )}
        <span className="flex-1" />
        {item && (
          <Button
            size="small"
            data-zephyr-action="log"
            title="Log a run (L)"
            onClick={() => setForm({ kind: 'run', test: { key: id, name: item.name } })}
          >
            <Play size={12} aria-hidden /> Log run
          </Button>
        )}
        {detail && (
          <IconButton
            label="Edit test case (E)"
            data-zephyr-action="edit"
            onClick={() => setEditing(id)}
          >
            <PencilEdit size={15} aria-hidden />
          </IconButton>
        )}
        {detail && (
          <IconButton
            label="Open in browser (O)"
            data-zephyr-action="open"
            onClick={() => browser(detail.url)}
          >
            <ExternalLink size={15} aria-hidden />
          </IconButton>
        )}
      </header>
      <div className="jira-ticket-body" tabIndex={-1}>
        {error && !detail ? (
          <Notice
            layout="page"
            title="This test case couldn’t be opened."
            action={{ label: 'Try again', run: () => void refetch() }}
          >
            {jiraError(error).message}
          </Notice>
        ) : (
          <>
            {item && (
              <>
                <h2 className="jira-title">{item.name}</h2>
                <div className="jira-facts">
                  <span className="jira-fact">
                    <OutcomeMark status={item.last} />
                    {item.last
                      ? `Last result: ${item.last.name}${item.lastAt ? `, ${shortDate(item.lastAt)}` : ''}`
                      : 'No recent result'}
                  </span>
                  {item.state && <span className="jira-fact">{item.state}</span>}
                  {item.priority && <span className="jira-fact">{item.priority} priority</span>}
                  <span className="jira-fact">
                    {item.owner ? (
                      <>
                        <Avatar name={item.owner.name} size={18} />
                        {item.owner.me ? 'You' : item.owner.name}
                      </>
                    ) : (
                      <>
                        <UserRound size={14} className="text-faint" aria-hidden /> No owner
                      </>
                    )}
                  </span>
                </div>
                {item.labels.length > 0 && (
                  <div className="jira-labels mt-3" aria-label="Labels">
                    {item.labels.map((label) => (
                      <span key={label} className="jira-label zephyr-label">
                        {label}
                      </span>
                    ))}
                  </div>
                )}
              </>
            )}
            {problem && (
              <Notice className="mt-4" onDismiss={() => setProblem('')}>
                {problem}
              </Notice>
            )}
            {readCaseDraft(account.site, id) && (
              <Notice
                tone="info"
                className="mt-4"
                action={{ label: 'Continue editing', run: () => setEditing(id) }}
              >
                You have changes here that aren’t in Zephyr yet.
              </Notice>
            )}
            {detail ? (
              <ZephyrPictures open={() => browser(detail.url)}>
                <Content
                  detail={detail}
                  openRun={openRun}
                  openCase={openCase}
                  openTicket={openTicket}
                />
              </ZephyrPictures>
            ) : (
              <LoadingState label="Loading test case" className="jira-loading">
                {[88, 94, 72, 0, 81, 46].map((width, index) => (
                  <i key={index} className="loading-line" style={{ width: `${width}%` }} />
                ))}
              </LoadingState>
            )}
          </>
        )}
      </div>
    </article>
  )
}

function Content({
  detail,
  openRun,
  openCase,
  openTicket,
}: {
  detail: ZephyrCaseDetail
  openRun: (id: string) => void
  openCase: (key: string) => void
  openTicket: (key: string) => void
}) {
  return (
    <>
      {detail.objective && (
        <Text title="Objective" pictures={detail.pictures.objective}>
          {detail.objective}
        </Text>
      )}
      {detail.precondition && (
        <Text title="Before you start" pictures={detail.pictures.precondition}>
          {detail.precondition}
        </Text>
      )}
      {detail.script && (
        <Text title="Instructions" code pictures={detail.pictures.script}>
          {detail.script}
        </Text>
      )}
      {detail.steps.length > 0 && (
        <section className="zephyr-section" aria-label="Steps">
          <h3>
            Steps <span className="text-faint tabular-nums">{detail.steps.length}</span>
          </h3>
          <ol className="zephyr-steps" data-plain>
            {detail.steps.map((step, index) => (
              <li key={index}>
                <span className="zephyr-step-number" aria-hidden>
                  {index + 1}
                </span>
                <div className="min-w-0">
                  {step.calls ? (
                    <p className="zephyr-text">
                      Do the steps of{' '}
                      <button
                        type="button"
                        className="jira-text-button"
                        onClick={() => openCase(step.calls!)}
                      >
                        {step.calls}
                      </button>
                    </p>
                  ) : (
                    <div className="zephyr-text">
                      <ZephyrText
                        text={step.action || 'No instructions.'}
                        pictures={step.pictures.action}
                      />
                    </div>
                  )}
                  {(step.data || step.expected) && (
                    <dl>
                      {step.data && (
                        <>
                          <dt>Data</dt>
                          <dd>
                            <ZephyrText text={step.data} pictures={step.pictures.data} />
                          </dd>
                        </>
                      )}
                      {step.expected && (
                        <>
                          <dt>Expected</dt>
                          <dd>
                            <ZephyrText text={step.expected} pictures={step.pictures.expected} />
                          </dd>
                        </>
                      )}
                    </dl>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}
      {!detail.steps.length && !detail.script && (
        <p className="jira-empty mt-6">This test case has no steps.</p>
      )}
      <section className="zephyr-section" aria-label="Runs">
        <h3>Runs</h3>
        {detail.runs.length ? (
          <ul className="zephyr-tickets">
            {detail.runs.map((run) => {
              const person = run.ranBy ?? run.assignee
              return (
                <li key={run.id}>
                  <button type="button" onClick={() => openRun(run.id)}>
                    <OutcomeMark status={run.status} />
                    <span className="min-w-0 flex-1 truncate">{run.cycle?.name ?? 'No cycle'}</span>
                    <span className="zephyr-note truncate">
                      {person ? (person.me ? 'You' : person.name) : 'Unassigned'}
                    </span>
                    <span className="zephyr-note shrink-0 tabular-nums">
                      {run.ended && run.status.outcome !== 'todo'
                        ? shortDate(run.ended)
                        : run.status.name}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="zephyr-note">It hasn’t been run, and isn’t part of a test cycle yet.</p>
        )}
        {detail.moreRuns && <p className="zephyr-note">Older runs are in Jira.</p>}
      </section>
      <LinkedTickets tickets={detail.tickets} hidden={detail.hiddenTickets} open={openTicket} />
    </>
  )
}
