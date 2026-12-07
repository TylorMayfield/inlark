import type { CheckProfile, LocalRepositoryStatus, RepositoryTaskDraft } from '@inlark/core'
import { IconButton, Select } from '@inlark/ui'
import { Play, Settings, Square } from '@inlark/ui/icons'
import { useEffect, useState } from 'react'
import { repositoryButton } from '../presentation'
import { stringPreference, useRepositoryPreference } from '../useRepositoryPreference'
import { checkActive, runState } from './model'
import { checkNeedsAttention, latestCheck } from './qa-model'
import { setupQaTask } from './qa-tasks'
import { RunResults } from './RunResults'
import { TestConfiguration } from './TestConfiguration'
import type { useRepositoryChecks } from './useRepositoryChecks'

export function QaCheckDetail({
  repositoryId,
  profile,
  status,
  controller,
  prepareTask,
  request,
  requestHandled,
}: {
  repositoryId: string
  profile: CheckProfile | undefined
  status: LocalRepositoryStatus
  controller: ReturnType<typeof useRepositoryChecks>
  prepareTask: (draft: RepositoryTaskDraft) => void
  request?: { profileId: string; runId?: string; sequence: number }
  requestHandled?: () => void
}) {
  const { environment, runs = [], busy } = controller
  const [settings, setSettings] = useState(false)
  const [runId, setRunId] = useRepositoryPreference(
    repositoryId,
    `qa-history-${profile?.id ?? 'missing'}`,
    '',
    stringPreference,
  )
  useEffect(() => {
    if (request && request.profileId === profile?.id) {
      setRunId(request.runId ?? '')
      requestHandled?.()
    }
  }, [request, profile?.id, setRunId, requestHandled])
  const history = runs
    .filter((run) => run.profile.id === profile?.id)
    .sort((a, b) => b.startedAt - a.startedAt)
  const selected =
    history.find((run) => run.id === runId) ??
    (profile ? latestCheck(history, profile.id, status.branch) : undefined)
  const running = runs.find((run) => checkActive(run.state))
  const blocker = !profile
    ? 'This scanner isn’t configured for this repository.'
    : !environment?.dockerAvailable
      ? 'Docker is required for this scanner.'
      : !environment.dockerfileExists
        ? 'Set up the test container to run this scanner.'
        : running && running.profile.id !== profile.id
          ? `${running.profile.name} is running.`
          : ''
  async function start() {
    if (!profile) return
    const next = await controller.start(profile.id)
    if (next) setRunId(next.id)
  }
  if (settings && environment)
    return (
      <TestConfiguration
        repositoryId={repositoryId}
        value={environment.configuration}
        busy={busy}
        save={controller.configure}
        close={() => setSettings(false)}
      />
    )
  return (
    <section className="qa-check-detail" aria-label={`${profile?.name ?? 'Scanner'} report`}>
      <div className="qa-check-toolbar">
        <div className="qa-check-history">
          {history.length > 0 && (
            <Select
              aria-label="Scanner run history"
              value={selected?.id ?? ''}
              options={[
                ...(!selected
                  ? [{ value: '', label: 'No run on this branch', disabled: true }]
                  : []),
                ...history.map((run) => ({
                  value: run.id,
                  label: `${new Date(run.startedAt).toLocaleString()} · ${run.branch ?? 'Detached HEAD'}`,
                })),
              ]}
              onValueChange={(id) => setRunId(id)}
            />
          )}
          <span
            className="qa-state"
            data-state={
              selected && checkNeedsAttention(selected) ? 'failed' : (selected?.state ?? 'unknown')
            }
          >
            {selected
              ? selected.partial
                ? 'Partial'
                : selected.state === 'passed' && checkNeedsAttention(selected)
                  ? 'Findings reported'
                  : runState(selected.state)
              : 'Not run'}
          </span>
        </div>
        <div className="qa-check-actions">
          <IconButton
            label="Scanner settings"
            disabled={!environment || !!running}
            onClick={() => setSettings(true)}
          >
            <Settings size={14} aria-hidden />
          </IconButton>
          {running && running.profile.id === profile?.id ? (
            <button
              type="button"
              className={repositoryButton}
              disabled={busy || running.state === 'cancelling'}
              onClick={() => void controller.cancel(running.id)}
            >
              <Square size={12} aria-hidden />
              {running.state === 'cancelling' ? 'Stopping…' : 'Stop scan'}
            </button>
          ) : (
            <button
              type="button"
              className="qa-primary"
              disabled={!!blocker || busy}
              onClick={() => void start()}
            >
              <Play size={12} aria-hidden />
              {busy ? 'Starting…' : 'Run scan'}
            </button>
          )}
        </div>
      </div>
      {blocker && (
        <div className="qa-context-note">
          <span>{blocker}</span>
          {!running && (
            <button type="button" onClick={() => prepareTask(setupQaTask())}>
              Set up with Codex
            </button>
          )}
        </div>
      )}
      {selected && (selected.branch !== status.branch || selected.commit !== status.head) && (
        <p className="qa-context-note">This run is from a different branch or revision.</p>
      )}
      {selected ? (
        <RunResults
          key={selected.id}
          compact
          run={selected}
          runs={runs}
          features={environment?.features ?? []}
          prepareTask={prepareTask}
        />
      ) : (
        <div className="checks-empty">
          <h3>No scan results yet</h3>
          <p>
            {profile
              ? `Run ${profile.name} to see its findings here.`
              : 'Set up the scanner for this app to collect its first report.'}
          </p>
          <button
            type="button"
            className={repositoryButton}
            onClick={() => prepareTask(setupQaTask())}
          >
            Set up QA
          </button>
        </div>
      )}
    </section>
  )
}
