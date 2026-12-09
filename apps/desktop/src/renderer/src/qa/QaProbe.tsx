import type { MaestroEnvironment, ProbePlan } from '@inlark/core'
import { Modal, Select } from '@inlark/ui'
import { useEffect, useState } from 'react'
import { useRepositoryServices } from '../repositories/runtime'
import { repositoryError } from '../repositories/presentation'
import { checkActive } from '../repositories/testing/model'
import type { QaSnapshot } from '../repositories/testing/qa-hub-model'

/** Every step is listed before anything runs, on a device that is discarded afterwards. */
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
  const [setup, setSetup] = useState('')
  const [startScreen, setStartScreen] = useState('')
  const [environment, setEnvironment] = useState<MaestroEnvironment | null>(null)
  const [deviceId, setDeviceId] = useState('')
  const [network, setNetwork] = useState('offline')
  const [confirmed, setConfirmed] = useState(false)
  const [timeout, setTimeout] = useState('900')
  const [plan, setPlan] = useState<ProbePlan | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const snapshot = snapshots.find((item) => item.app.repository.id === appId)

  useEffect(() => {
    let current = true
    setEnvironment(null)
    services.flows.maestroEnvironment(appId).then(
      (value) => current && setEnvironment(value),
      (cause) =>
        current && setError(repositoryError(cause, 'Could not check test devices. Try again.')),
    )
    return () => {
      current = false
    }
  }, [appId, services])
  useEffect(() => {
    let current = true
    setPlan(null)
    setError('')
    services.flows
      .probePlan(appId, { setup: setup || null, startScreen: startScreen || null })
      .then(
        (value) => current && setPlan(value),
        (cause) =>
          current && setError(repositoryError(cause, 'Could not plan the probes. Try again.')),
      )
    return () => {
      current = false
    }
  }, [appId, setup, startScreen, services])

  // Connected devices hold real data, so only disposable ones are offered.
  const devices =
    environment?.devices.filter((device) => device.id.startsWith('inlark-headless-')) ?? []
  const device = devices.some((item) => item.id === deviceId) ? deviceId : (devices[0]?.id ?? '')
  const blocker = !environment
    ? 'Checking test devices…'
    : !environment.installed
      ? 'Install Docker to run Android probes.'
      : !device
        ? 'Install an Android system image in Android Studio to get a throwaway device.'
        : snapshot?.runs.some((run) => checkActive(run.state))
          ? 'A check is already running in this app.'
          : !plan
            ? error
              ? ' '
              : 'Planning probes…'
            : network === 'online' && !confirmed
              ? 'Confirm the test backend, or run offline.'
              : ''

  async function run() {
    setBusy(true)
    setError('')
    try {
      const result = await services.flows.runProbes(appId, {
        setup: setup || null,
        startScreen: startScreen || null,
        deviceId: device,
        timeoutSeconds: Number(timeout),
        offline: network === 'offline',
      })
      await started(appId, result.id)
    } catch (cause) {
      setError(repositoryError(cause, 'Could not start the probe run. Try again.'))
      setBusy(false)
    }
  }
  const field = (
    label: string,
    value: string,
    options: { value: string; label: string }[],
    change: (value: string) => void,
  ) => (
    <label className="qa-hub-field">
      {label}
      <Select
        aria-label={label}
        value={value}
        options={options}
        disabled={busy}
        onValueChange={change}
      />
    </label>
  )
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
      title="Probe screens"
      className="qa-hub-run-modal"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (!blocker) void run()
        }}
      >
        {field(
          'App',
          appId,
          snapshots.map((item) => ({
            value: item.app.repository.id,
            label: item.app.repository.name,
          })),
          (value) => {
            setAppId(value)
            setSetup('')
            setStartScreen('')
            setConfirmed(false)
          },
        )}
        {field(
          'Before each probe',
          setup,
          [
            { value: '', label: 'Launch a fresh install' },
            ...(plan?.setups ?? (setup ? [setup] : [])).map((file) => ({
              value: file,
              label: `Run ${file}`,
            })),
          ],
          setSetup,
        )}
        {plan &&
          field(
            'Starting screen',
            plan.startScreen ?? '',
            plan.screens.map(([value, label]) => ({ value, label })),
            setStartScreen,
          )}
        {devices.length > 1 &&
          field(
            'Throwaway device',
            device,
            devices.map((item) => ({ value: item.id, label: item.name })),
            setDeviceId,
          )}
        {field(
          'Network',
          network,
          [
            { value: 'offline', label: 'Offline' },
            { value: 'online', label: 'Online, using a test backend' },
          ],
          (value) => {
            setNetwork(value)
            setConfirmed(false)
          },
        )}
        {network === 'online' && (
          <label className="qa-hub-help">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
            />{' '}
            This build talks to a test backend, not to real accounts or data.
          </label>
        )}
        {field(
          'Time limit',
          timeout,
          [
            { value: '300', label: '5 minutes' },
            { value: '900', label: '15 minutes' },
            { value: '1800', label: '30 minutes' },
          ],
          setTimeout,
        )}
        {plan && (
          <>
            <p className="qa-hub-help">
              {plan.probes.length} {plan.probes.length === 1 ? 'probe' : 'probes'} of {plan.appId}.
              Only a crash is reported as a finding.
              {plan.skipped.length > 0 &&
                ` Not probed: ${plan.skipped.map((item) => item.screen).join(', ')}.`}
            </p>
            <ol className="qa-hub-probe-steps" aria-label="Planned probes" tabIndex={0}>
              {plan.probes.map((probe) => (
                <li key={probe.file}>
                  {probe.title}
                  <small>{probe.steps.join(' → ')}</small>
                </li>
              ))}
            </ol>
          </>
        )}
        {blocker.trim() && (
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
            {busy ? 'Starting…' : 'Run probes'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
