import type { MaestroEnvironment, ProbePlan } from '@inlark/core'
import { Modal, Select } from '@inlark/ui'
import { useEffect, useState } from 'react'
import { useRepositoryServices } from '../repositories/runtime'
import { repositoryError } from '../repositories/presentation'
import { checkActive } from '../repositories/testing/model'
import type { QaSnapshot } from '../repositories/testing/qa-hub-model'

/** One decision: start. The steps stay inspectable, but nothing needs configuring. */
export function QaProbe({
  initialApp,
  snapshots,
  close,
  started,
}: {
  initialApp: string
  snapshots: QaSnapshot[]
  close: () => void
  started: (appId: string, runId: string) => Promise<void>
}) {
  const services = useRepositoryServices()
  const [appId, setAppId] = useState(initialApp)
  const [environment, setEnvironment] = useState<MaestroEnvironment | null>(null)
  const [plan, setPlan] = useState<ProbePlan | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const snapshot = snapshots.find((item) => item.app.repository.id === appId)

  useEffect(() => {
    let current = true
    setEnvironment(null)
    setPlan(null)
    setError('')
    services.flows.maestroEnvironment(appId).then(
      (value) => current && setEnvironment(value),
      (cause) =>
        current && setError(repositoryError(cause, 'Could not check this computer. Try again.')),
    )
    services.flows.probePlan(appId, { setup: null, startScreen: null }).then(
      (value) => current && setPlan(value),
      (cause) =>
        current && setError(repositoryError(cause, 'Could not plan the exploration. Try again.')),
    )
    return () => {
      current = false
    }
  }, [appId, services])

  const hasDevice = environment?.devices.some((item) => item.id.startsWith('inlark-headless-'))
  const blocker =
    environment && !environment.installed
      ? 'Install Docker in Settings → Tools to explore Android apps.'
      : environment && !hasDevice
        ? 'Install an Android system image in Android Studio to get a throwaway test device.'
        : snapshot?.runs.some((run) => checkActive(run.state))
          ? 'A check is already running in this app.'
          : !environment || (!plan && !error)
            ? 'Preparing…'
            : ''

  async function run() {
    setBusy(true)
    setError('')
    try {
      const result = await services.flows.runProbes(appId, { setup: null, startScreen: null })
      await started(appId, result.id)
    } catch (cause) {
      setError(repositoryError(cause, 'Could not start the exploration. Try again.'))
      setBusy(false)
    }
  }
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
      title="Explore app"
      className="qa-hub-run-modal"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (!blocker) void run()
        }}
      >
        {snapshots.length > 1 && (
          <label className="qa-hub-field">
            App
            <Select
              aria-label="App"
              value={appId}
              disabled={busy}
              options={snapshots.map((item) => ({
                value: item.app.repository.id,
                label: item.app.repository.name,
              }))}
              onValueChange={setAppId}
            />
          </label>
        )}
        <p className="qa-hub-run-brief">
          inlark builds the app, starts a throwaway Android device with no network, and opens every
          screen it can reach, with unusual input and rotation. Only crashes are reported. Nothing
          on your computer or accounts is touched.
        </p>
        {plan && (
          <details className="qa-hub-instructions">
            <summary>
              {plan.probes.length} {plan.probes.length === 1 ? 'probe' : 'probes'} of {plan.appId}
            </summary>
            <ol className="qa-hub-probe-steps" aria-label="Planned probes">
              {plan.probes.map((probe) => (
                <li key={probe.file}>
                  {probe.title}
                  <small>{probe.steps.join(' → ')}</small>
                </li>
              ))}
            </ol>
            {plan.skipped.length > 0 && (
              <p className="qa-hub-help">
                Not reachable safely: {plan.skipped.map((item) => item.screen).join(', ')}.
              </p>
            )}
          </details>
        )}
        {blocker && (
          <div className="qa-hub-blocker">
            <p>{blocker}</p>
          </div>
        )}
        {error && (
          <p className="qa-hub-error" role="alert">
            {error}
          </p>
        )}
        <footer className="qa-hub-modal-actions">
          <button type="button" className="qa-hub-button" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button type="submit" className="qa-hub-primary" disabled={busy || !!blocker}>
            {busy ? 'Starting…' : 'Explore app'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
