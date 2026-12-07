import type { LocalRepositoryStatus, RepositoryTaskDraft } from '@inlark/core'
import { Box, Check, Play, RefreshCw, Settings, Square, Terminal, X } from '@inlark/ui/icons'
import { IconButton } from '@inlark/ui'
import { useEffect, useState } from 'react'
import { checkActive, elapsed, runState, setupTestTask } from './model'
import { exploratoryTestingTask } from './flow-tasks'
import type { useRepositoryChecks } from './useRepositoryChecks'
import { TestConfiguration } from './TestConfiguration'
import { RunResults } from './RunResults'
import { repositoryButton } from '../presentation'
import { useRepositoryPreference, stringPreference } from '../useRepositoryPreference'
import './testing.css'

export function RepositoryChecks({
  repositoryId,
  status,
  prepareTask,
  controller,
  request,
  requestHandled,
}: {
  repositoryId: string
  status: LocalRepositoryStatus
  prepareTask: (draft: RepositoryTaskDraft) => void
  controller: ReturnType<typeof useRepositoryChecks>
  request?: { profileId: string; runId?: string; sequence: number }
  requestHandled?: () => void
}) {
  const { environment, runs, error, busy } = controller
  const [profileId, setProfileId] = useRepositoryPreference(
    repositoryId,
    'check-profile',
    '',
    stringPreference,
  )
  const [runId, setRunId] = useRepositoryPreference(repositoryId, 'check-run', '', stringPreference)
  const [settings, setSettings] = useState(false)
  const profile =
    environment?.configuration.profiles.find((p) => p.id === profileId) ??
    (!profileId ? environment?.configuration.profiles[0] : undefined)
  const requestedRun = runs?.find((r) => r.id === runId)
  const selected =
    requestedRun && (!profile || requestedRun.profile.id === profile.id)
      ? requestedRun
      : runs?.find((r) => r.profile.id === profile?.id && r.branch === status.branch)
  const running = runs?.find((r) => checkActive(r.state))
  useEffect(() => {
    if (request) {
      setProfileId(request.profileId)
      setRunId(request.runId ?? '')
      requestHandled?.()
    }
  }, [request, requestHandled, setProfileId, setRunId])
  async function start() {
    if (profile) {
      const next = await controller.start(profile.id)
      if (next) setRunId(next.id)
    }
  }
  return (
    <section className="checks-workspace" aria-label="Repository tests">
      <header className="checks-section-heading">
        <div>
          <h2>Container checks</h2>
          <p>Run checks in Docker. Keep the results, coverage, and history together.</p>
        </div>
        <div className="checks-heading-actions">
          <button
            type="button"
            className={repositoryButton}
            onClick={() => prepareTask(exploratoryTestingTask())}
          >
            Explore with Codex
          </button>
          <IconButton
            label="Refresh test results"
            onClick={() => void controller.refresh()}
            disabled={busy}
          >
            <RefreshCw size={14} aria-hidden />
          </IconButton>
          <IconButton
            label="Test settings"
            disabled={!environment || !!running}
            onClick={() => setSettings(!settings)}
          >
            <Settings size={14} aria-hidden />
          </IconButton>
          {running ? (
            <button
              type="button"
              className={repositoryButton}
              disabled={busy || running.state === 'cancelling'}
              onClick={() => void controller.cancel(running.id)}
            >
              <Square size={12} aria-hidden />
              {running.state === 'cancelling' ? 'Stopping…' : 'Stop run'}
            </button>
          ) : (
            <button
              type="button"
              className={repositoryButton + ' bg-primary-solid text-white'}
              disabled={
                busy ||
                !environment?.dockerAvailable ||
                !environment.dockerfileExists ||
                !profile ||
                settings
              }
              onClick={() => void start()}
            >
              <Play size={12} aria-hidden />
              {busy ? 'Starting…' : profile ? `Run ${profile.name}` : 'Choose a check'}
            </button>
          )}
        </div>
      </header>
      {error && (
        <p role="alert" className="checks-error">
          {error}
          <button type="button" onClick={() => void controller.refresh()}>
            Try again
          </button>
        </p>
      )}
      {environment?.featureError && (
        <p className="checks-notice">
          {environment.featureError} Test runs are still available; fix .inlark/features.json to
          restore feature coverage.
        </p>
      )}
      {!environment && !error && (
        <div className="checks-loading" aria-label="Loading test workspace">
          <div />
          <div />
          <div />
        </div>
      )}
      {environment && settings ? (
        <TestConfiguration
          value={environment.configuration}
          repositoryId={repositoryId}
          busy={busy}
          save={controller.configure}
          close={() => setSettings(false)}
        />
      ) : (
        environment && (
          <>
            {!environment.dockerAvailable && (
              <p className="checks-notice">
                Docker is not installed. Install it in Settings → Tools, then refresh this
                workspace.
              </p>
            )}
            {!environment.dockerfileExists && (
              <div className="checks-setup">
                <Box size={21} aria-hidden />
                <div>
                  <h3>Give this project a test environment</h3>
                  <p>
                    Codex can create a Dockerfile that matches the project’s frameworks and test
                    tools. Review the changes, then run a check.
                  </p>
                </div>
                <button
                  type="button"
                  className={repositoryButton}
                  onClick={() => prepareTask(setupTestTask())}
                >
                  Set up with Codex
                </button>
                <button
                  type="button"
                  className="checks-text-button"
                  disabled={busy}
                  onClick={() => void controller.scaffold()}
                >
                  Use Node starter
                </button>
              </div>
            )}
            <div className="checks-layout">
              <aside className="checks-navigation" aria-label="Checks and history">
                <div className="checks-list-heading">Checks</div>
                {environment.configuration.profiles.map((item) => {
                  const last = runs?.find((r) => r.profile.id === item.id)
                  return (
                    <button
                      type="button"
                      className="checks-profile"
                      key={item.id}
                      aria-pressed={profile?.id === item.id}
                      onClick={() => {
                        setProfileId(item.id)
                        setRunId(
                          runs?.find(
                            (run) => run.profile.id === item.id && run.branch === status.branch,
                          )?.id ?? '',
                        )
                      }}
                    >
                      <Terminal size={14} aria-hidden />
                      <span>
                        <strong>{item.name}</strong>
                        <small>
                          {item.kind === 'diagnostic'
                            ? 'Diagnostic'
                            : item.kind === 'unit'
                              ? 'Unit tests'
                              : item.kind === 'e2e'
                                ? 'End-to-end'
                                : 'Custom check'}
                        </small>
                      </span>
                      {last && (
                        <span className="checks-history-status" data-state={last.state}>
                          {last.state === 'passed' ? (
                            <Check size={12} aria-label="Last run passed" />
                          ) : last.state === 'failed' ? (
                            <X size={12} aria-label="Last run failed" />
                          ) : (
                            <span>{checkActive(last.state) ? 'Running' : ''}</span>
                          )}
                        </span>
                      )}
                    </button>
                  )
                })}
                <div className="checks-list-heading checks-history-heading">
                  Run history<span>{runs?.length ?? 0}</span>
                </div>
                <div className="checks-history-list">
                  {runs?.map((run) => (
                    <button
                      type="button"
                      className="checks-history-item"
                      key={run.id}
                      aria-pressed={selected?.id === run.id}
                      onClick={() => {
                        setProfileId(run.profile.id)
                        setRunId(run.id)
                      }}
                    >
                      <span className="checks-history-name">
                        {run.profile.name}
                        <small>
                          {new Date(run.startedAt).toLocaleDateString(undefined, {
                            month: 'short',
                            day: 'numeric',
                          })}{' '}
                          at{' '}
                          {new Date(run.startedAt).toLocaleTimeString([], {
                            hour: 'numeric',
                            minute: '2-digit',
                          })}
                        </small>
                      </span>
                      <span className="checks-history-state" data-state={run.state}>
                        {runState(run.state)}
                        <small>{elapsed(run)}</small>
                      </span>
                    </button>
                  ))}
                  {runs?.length === 0 && (
                    <p className="checks-help">
                      Completed runs and their results will stay here. The 40 most recent runs are
                      kept on this device.
                    </p>
                  )}
                </div>
              </aside>
              <div className="checks-detail">
                {selected ? (
                  <RunResults
                    key={selected.id}
                    run={selected}
                    runs={runs ?? []}
                    features={environment.features}
                    prepareTask={prepareTask}
                  />
                ) : (
                  <div className="checks-empty checks-first-run">
                    <Terminal size={25} aria-hidden />
                    <h3>Ready when your tests are</h3>
                    <p>
                      Select a check on the left and run it in a fresh container. You’ll be able to
                      inspect failures, read the output, and compare coverage here.
                    </p>
                    <code>{profile?.command}</code>
                    <p>{status.branch ?? 'Detached HEAD'} · Current working files</p>
                  </div>
                )}
              </div>
            </div>
          </>
        )
      )}
    </section>
  )
}
