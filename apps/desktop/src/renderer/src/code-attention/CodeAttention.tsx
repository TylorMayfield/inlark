import { useEffect, useRef, useState } from 'react'
import { IconButton } from '@inlark/ui'
import { ArrowLeft, RefreshCw } from '@inlark/ui/icons'
import type { Project } from '../Projects'
import type { CodeLocation } from '../CodeProjects'
import { QaEntryDetails, QaIssueAction, QaIssueDetails } from '../qa/QaDetails'
import { QaNewRun } from '../qa/QaNewRun'
import type { QaRunRequest } from '../qa/QaNewRun'
import type { QaSnapshot } from '../repositories/testing/qa-hub-model'
import { TaskConversation } from '../repositories/TaskConversation'
import { useRepositoryTasks } from '../repositories/useRepositoryTasks'
import { stringPreference, useRepositoryPreference } from '../repositories/useRepositoryPreference'
import { useAttention } from './useAttention'
import type { AttentionItem } from './attention-model'
import { survivedFix } from './fix-path'
import { ChangesPanel } from './ChangesPanel'
import '../qa/qa-hub.css'
import '../repositories/repository-tasks.css'
import './code-attention.css'

const groups = [
  { id: 'attention', label: 'Needs attention' },
  { id: 'progress', label: 'In progress' },
] as const

export function CodeAttention({
  accountId,
  projects,
  loading,
  error,
  retry,
  manage,
  select,
}: {
  accountId: string
  projects: Project[]
  loading: boolean
  error: boolean
  retry: () => void
  manage: () => void
  select: (location: CodeLocation) => void
}) {
  const portfolio = useAttention(projects)
  const { items, snapshots } = portfolio
  const [selected, setSelected] = useRepositoryPreference(
    accountId,
    'attention-selection',
    '',
    stringPreference,
  )
  const [newRun, setNewRun] = useState<QaRunRequest | null>(null)
  const detail = useRef<HTMLElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const rows = useRef(new Map<string, HTMLButtonElement>())
  // Branching, committing and pushing can all remove a row. Keep what is open until it is left.
  const listed = items.find((candidate) => candidate.key === selected)
  const held = useRef<AttentionItem>(undefined)
  if (listed) held.current = listed
  const kept =
    held.current?.key === selected && held.current.kind !== 'run' ? held.current : undefined
  const item: AttentionItem | undefined =
    listed ?? (kept?.kind === 'changes' ? { ...kept, title: `Changes on ${kept.label}` } : kept)
  const snapshot = snapshots.find((candidate) => candidate.app.repository.id === item?.appId)
  const checking = loading || snapshots.some((candidate) => candidate.loading)
  const unavailable = snapshots.filter((candidate) => candidate.errors.length)

  function close() {
    const row = rows.current.get(selected)
    setSelected('')
    requestAnimationFrame(() => row?.focus())
  }
  function open(target: AttentionItem, section: CodeLocation['section']) {
    const app = snapshots.find((candidate) => candidate.app.repository.id === target.appId)!.app
    select({
      projectId: app.projectId,
      repositoryId: target.appId,
      section,
      taskId: target.kind === 'task' ? target.task.id : undefined,
      sequence: Date.now(),
    })
  }

  // Narrow layouts replace the list with the details, so focus has to follow.
  const shown = item?.key
  useEffect(() => {
    if (shown && list.current && !list.current.getClientRects().length) detail.current?.focus()
  }, [shown])

  const keys = useRef<(event: KeyboardEvent) => void>(() => {})
  keys.current = (event) => {
    const target = event.target instanceof Element ? event.target : null
    if (
      newRun ||
      event.defaultPrevented ||
      event.isComposing ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      target?.closest(
        'input, textarea, select, [contenteditable], dialog, [role="dialog"], [role="menu"], [role="listbox"]',
      )
    )
      return
    const key = event.key.toLowerCase()
    if (key === 'escape' && item) {
      event.preventDefault()
      close()
      return
    }
    // Arrows keep scrolling the detail pane; J and K move between items from anywhere.
    const arrows = !!target && !!list.current?.contains(target)
    const step =
      key === 'j' || (arrows && key === 'arrowdown')
        ? 1
        : key === 'k' || (arrows && key === 'arrowup')
          ? -1
          : 0
    if (!step || !items.length) return
    event.preventDefault()
    const index = items.findIndex((candidate) => candidate.key === selected)
    const next = items[index < 0 ? 0 : Math.max(0, Math.min(items.length - 1, index + step))]!
    setSelected(next.key)
    rows.current.get(next.key)?.focus()
  }
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keys.current(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  return (
    <section
      className="code-attention qa-hub"
      aria-label="Needs attention"
      data-open={item ? '' : undefined}
    >
      <div ref={list} className="code-attention-list">
        <header className="code-attention-header">
          <h1>Needs attention</h1>
          <IconButton
            label="Refresh"
            disabled={portfolio.refreshing || loading}
            onClick={() => {
              retry()
              void portfolio.refresh()
            }}
          >
            <RefreshCw
              size={15}
              aria-hidden
              className={portfolio.refreshing ? 'qa-hub-refreshing' : undefined}
            />
          </IconButton>
        </header>
        <div className="code-attention-scroll">
          {error && (
            <p className="code-attention-note" role="alert">
              Could not load repositories.{' '}
              <button type="button" onClick={retry}>
                Retry
              </button>
            </p>
          )}
          {!!unavailable.length && (
            <p className="code-attention-note" role="status">
              Some results are unavailable for{' '}
              {unavailable.map((candidate) => candidate.app.repository.name).join(', ')}. Open the
              repository to see why.
            </p>
          )}
          {groups.map((group) => {
            const members = items.filter((candidate) => candidate.group === group.id)
            if (!members.length) return null
            return (
              <section key={group.id} aria-label={group.label}>
                {/* The page title already names the first group. */}
                <h2 className={group.id === 'attention' ? 'sr-only' : undefined}>
                  {group.label} <span>{members.length}</span>
                </h2>
                <ul>
                  {members.map((member) => (
                    <li key={member.key}>
                      <button
                        type="button"
                        ref={(node) => {
                          if (node) rows.current.set(member.key, node)
                          else rows.current.delete(member.key)
                        }}
                        aria-current={member.key === selected ? 'true' : undefined}
                        onClick={() => setSelected(member.key)}
                      >
                        <span className="code-attention-title">{member.title}</span>
                        <span className="code-attention-app">{member.appName}</span>
                        <span className="qa-hub-status" data-state={member.tone}>
                          {member.label}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )
          })}
          {!items.length && !error && (
            <div className="qa-hub-empty" role="status">
              {checking ? (
                <p>Checking your repositories…</p>
              ) : !snapshots.length ? (
                <>
                  <h3>No repositories yet</h3>
                  <p>Link a repository to a project to see its findings and tasks here.</p>
                  <button type="button" className="qa-hub-button" onClick={manage}>
                    Manage projects
                  </button>
                </>
              ) : (
                !unavailable.length && (
                  <>
                    <h3>All clear</h3>
                    <p>No findings, unfinished tasks or uncommitted work.</p>
                  </>
                )
              )}
            </div>
          )}
        </div>
      </div>
      <article
        ref={detail}
        tabIndex={-1}
        className="code-attention-detail"
        aria-label="Item details"
      >
        {item && snapshot ? (
          <>
            <header className="qa-hub-detail-heading">
              <IconButton label="Back to list" onClick={close}>
                <ArrowLeft size={16} aria-hidden />
              </IconButton>
              <span className="qa-hub-app-label">{item.appName}</span>
              <button
                type="button"
                className="qa-hub-button"
                onClick={() =>
                  open(
                    item,
                    item.kind === 'task' ? 'tasks' : item.kind === 'changes' ? 'changes' : 'qa',
                  )
                }
              >
                Open repository
              </button>
              {/* A task conversation has its own title. */}
              {(item.kind !== 'task' || !snapshot.status) && <h2>{item.title}</h2>}
            </header>
            <Detail
              key={item.key}
              item={item}
              snapshot={snapshot}
              prepare={setNewRun}
              select={setSelected}
              refresh={() => portfolio.refresh(true)}
              open={open}
            />
          </>
        ) : (
          <div className="qa-hub-empty">
            <p>Select an item, or press J and K to move through the list.</p>
          </div>
        )}
      </article>
      {newRun && (
        <QaNewRun
          request={newRun}
          snapshots={snapshots}
          close={() => setNewRun(null)}
          completed={async (appId, kind, id) => {
            await portfolio.refresh(true)
            // A fix task stays with its finding.
            if (!newRun.draft || item?.kind !== 'finding')
              setSelected(JSON.stringify([appId, kind, id]))
          }}
        />
      )}
    </section>
  )
}

type DetailProps = {
  item: AttentionItem
  snapshot: QaSnapshot
  prepare: (request: QaRunRequest) => void
  select: (key: string) => void
  refresh: () => Promise<void>
  open: (item: AttentionItem, section: CodeLocation['section']) => void
}

function Detail(props: DetailProps) {
  const { item, snapshot, prepare, select, refresh, open } = props
  if (item.kind === 'finding' || item.kind === 'task')
    return <FixDetail item={item} snapshot={snapshot} prepare={prepare} />
  if (item.kind === 'changes')
    return <ChangesPanel repository={snapshot.app.repository} working={false} />
  return (
    <div className="qa-hub-detail-body">
      <QaEntryDetails
        entry={item.entry}
        snapshot={snapshot}
        prepare={prepare}
        selectIssue={(issue) => select(issue.key)}
        refresh={refresh}
        openCode={() => open(item, 'qa')}
      />
    </div>
  )
}

type FixStep = 'finding' | 'fix' | 'changes'

/** Finding, fix and changes are one path; the current step opens first. */
function FixDetail({
  item,
  snapshot,
  prepare,
}: {
  item: Extract<AttentionItem, { kind: 'finding' | 'task' }>
  snapshot: QaSnapshot
  prepare: (request: QaRunRequest) => void
}) {
  const controller = useRepositoryTasks(item.appId)
  const saved = item.task
  const task = controller.tasks?.find((candidate) => candidate.id === saved?.id) ?? saved
  const [chosen, setChosen] = useState<FixStep | null>(null)
  const retry = item.kind === 'finding' && !!task && survivedFix(item.issue, task)
  const current: FixStep =
    !task || retry
      ? 'finding'
      : task.state === 'completed' && snapshot.status?.changes.length
        ? 'changes'
        : 'fix'
  const steps: { id: FixStep; label: string; disabled?: boolean }[] = [
    ...(item.kind === 'finding' ? [{ id: 'finding' as const, label: 'Finding' }] : []),
    { id: 'fix', label: 'Fix', disabled: !task },
    { id: 'changes', label: 'Changes', disabled: !task || !snapshot.status },
  ]
  const step = chosen ?? current
  // Committing empties the working tree; stay on Changes to push and open the pull request.
  useEffect(() => {
    if (step === 'changes') setChosen('changes')
  }, [step])
  return (
    <>
      <nav className="code-attention-steps" aria-label="Fix progress">
        {steps.map(({ id, label, disabled }) => (
          <button
            key={id}
            type="button"
            disabled={disabled}
            aria-current={step === id ? 'step' : undefined}
            onClick={() => setChosen(id)}
          >
            {label}
          </button>
        ))}
      </nav>
      {step === 'finding' && item.kind === 'finding' ? (
        <>
          <div className="qa-hub-detail-body">
            <QaIssueDetails issue={item.issue} snapshot={snapshot} />
          </div>
          {(!task || retry) && (
            <QaIssueAction
              issue={item.issue}
              snapshot={snapshot}
              prepare={(request) => {
                setChosen(null)
                prepare(request)
              }}
            />
          )}
        </>
      ) : step === 'changes' ? (
        <ChangesPanel repository={snapshot.app.repository} working={controller.running} />
      ) : (
        <div className="qa-hub-detail-body code-attention-task">
          {task && snapshot.status ? (
            <TaskConversation
              task={task}
              status={snapshot.status}
              controller={controller}
              reviewChanges={() => setChosen('changes')}
              focusOnOpen={false}
            />
          ) : (
            <p className="code-attention-note">Open the local checkout to continue this task.</p>
          )}
        </div>
      )}
    </>
  )
}
