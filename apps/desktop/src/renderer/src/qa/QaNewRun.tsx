import type { MaestroEnvironment, RepositoryTaskDraft } from '@inlark/core'
import { Modal, Select } from '@inlark/ui'
import { useCallback, useEffect, useState } from 'react'
import { useRepositoryServices } from '../repositories/runtime'
import { repositoryError } from '../repositories/presentation'
import { maestroTarget, type QaSnapshot } from '../repositories/testing/qa-hub-model'
import { checkActive, captureScreensTask } from '../repositories/testing/model'
import {
  documentWorkflowsTask,
  securityAuditTask,
  setupQaTask,
  digestQaTask,
} from '../repositories/testing/qa-tasks'
import { exploratoryTestingTask, maestroTestTask } from '../repositories/testing/flow-tasks'
import { MaestroDeviceSetup } from './MaestroDeviceSetup'
import { MaestroAppSetup } from './MaestroAppSetup'

export type QaRunRequest = {
  appId?: string
  mode?: string
  draft?: RepositoryTaskDraft
  flowId?: string
  files?: string[]
  deviceId?: string
}
const actions = [
  { value: 'maestro', label: 'Maestro device tests' },
  { value: 'flows', label: 'Discover workflows & Maestro tests' },
  { value: 'exploratory', label: 'Explore edge cases' },
  { value: 'react-doctor', label: 'React Doctor' },
  { value: 'expo-doctor', label: 'Expo Doctor' },
  { value: 'security', label: 'Cloudflare security audit' },
  { value: 'screens', label: 'Capture screens' },
  { value: 'setup', label: 'Set up QA with Codex' },
  { value: 'digest', label: 'Review recorded results' },
]
export function QaNewRun({
  request,
  snapshots,
  close,
  completed,
}: {
  request: QaRunRequest
  snapshots: QaSnapshot[]
  close: () => void
  completed: (appId: string, kind: 'check' | 'task', id: string) => Promise<void>
}) {
  const services = useRepositoryServices()
  const [appId, setAppId] = useState(request.appId ?? snapshots[0]?.app.repository.id ?? '')
  const [mode, setMode] = useState(request.mode ?? (request.draft ? 'draft' : 'maestro'))
  const [deviceId, setDeviceId] = useState<string | null>(request.deviceId ?? null)
  const [files, setFiles] = useState<string[] | null>(request.files ?? null)
  const [timeout, setTimeout] = useState('900')
  const [starting, setBusy] = useState(false)
  const [deviceBusy, setDeviceBusy] = useState(false)
  const busy = starting || deviceBusy
  const [deviceEnvironment, setDeviceEnvironment] = useState<MaestroEnvironment | null>(null)
  const [error, setError] = useState('')
  const [createdId, setCreatedId] = useState('')
  const [fileQuery, setFileQuery] = useState('')
  const [appCheck, setAppCheck] = useState<{ target: string; blocker: string } | null>(null)
  const snapshot = snapshots.find((item) => item.app.repository.id === appId)
  const flow = snapshot?.catalog?.flows.find((flow) => flow.id === request.flowId)
  const maestro = deviceEnvironment ?? snapshot?.maestro
  // Summary snapshots carry no device tooling; load it for whatever the dialog has selected.
  const needsDevices = mode === 'maestro' && !!snapshot && !maestro
  useEffect(() => {
    if (!needsDevices) return
    let current = true
    services.flows
      .maestroEnvironment(appId)
      .catch((cause) => ({
        installed: false,
        devicePlatforms: [],
        devices: [],
        scripts: [],
        error: repositoryError(cause, 'Could not check Maestro. Refresh devices to try again.'),
      }))
      .then((environment) => {
        if (current) setDeviceEnvironment(environment)
      })
    return () => {
      current = false
    }
  }, [needsDevices, appId, services])
  const availableFiles = maestro?.scripts ?? []
  const target = flow ? maestroTarget(flow) : 'either'
  const devices = (maestro?.devices ?? []).filter(
    (device) => target === 'either' || device.platform === target,
  )
  const selectedFiles =
    files ??
    (request.flowId ? (flow?.maestro?.files ?? []) : availableFiles.map((item) => item.file))
  const visibleFiles = [
    ...availableFiles.filter((item) => !request.flowId || flow?.maestro?.files.includes(item.file)),
    ...selectedFiles
      .filter((file) => !availableFiles.some((item) => item.file === file))
      .map((file) => ({ file, name: 'Test file unavailable', appId: null })),
  ]
  const device = deviceId ?? devices[0]?.id ?? ''
  const selectedDevice = devices.find((item) => item.id === device)
  const appTarget = JSON.stringify([appId, device, [...selectedFiles].sort()])
  const onAppCheck = useCallback(
    (blocker: string) => setAppCheck({ target: appTarget, blocker }),
    [appTarget],
  )
  const deviceOptions = [
    ...(!device && devices.length
      ? [{ value: '', label: 'Choose a running device', disabled: true }]
      : []),
    ...(device && !devices.some((item) => item.id === device)
      ? [{ value: device, label: `Unavailable device · ${device}`, disabled: true }]
      : []),
    ...devices.map((item) => ({
      value: item.id,
      label: `${item.name} · ${item.platform === 'ios' ? 'iOS' : 'Android'}`,
    })),
  ]
  const firstDeviceId = devices[0]?.id
  useEffect(() => {
    if (deviceId === null && firstDeviceId) setDeviceId(firstDeviceId)
  }, [deviceId, firstDeviceId])
  useEffect(() => {
    if (files === null && maestro)
      setFiles(
        request.flowId ? (flow?.maestro?.files ?? []) : availableFiles.map((item) => item.file),
      )
  }, [files, maestro, request.flowId, flow?.maestro?.files, availableFiles])
  const profile = snapshot?.environment?.configuration.profiles.find((item) =>
    mode.startsWith('check:')
      ? item.id === mode.slice(6)
      : `${item.id} ${item.name}`.toLowerCase().replaceAll(' ', '-').includes(mode),
  )
  const doctor = mode === 'react-doctor' || mode === 'expo-doctor' || mode.startsWith('check:')
  const draft =
    request.draft && mode === 'draft'
      ? request.draft
      : mode === 'flows'
        ? documentWorkflowsTask()
        : mode === 'exploratory'
          ? exploratoryTestingTask(request.flowId)
          : mode === 'security'
            ? securityAuditTask()
            : mode === 'screens'
              ? captureScreensTask()
              : mode === 'digest'
                ? digestQaTask(snapshot?.runs ?? [], snapshot?.environment?.qaReports ?? [])
                : mode === 'maestro-test'
                  ? maestroTestTask(request.flowId)
                  : setupQaTask()
  const running = snapshot?.runs.find((run) => checkActive(run.state))
  const setupBlocker = !snapshot?.status
    ? 'Open this app in Code and choose its local checkout first.'
    : snapshot.status.operation
      ? snapshot.status.operation
      : snapshot.tasks.some((task) => task.state === 'running')
        ? 'A Codex task is already working in this app. Save this task for later or wait for it to finish.'
        : running
          ? `${running.profile.name} is already running. Stop it or wait for it to finish.`
          : mode === 'maestro'
            ? !maestro
              ? 'Checking test devices…'
              : !maestro.installed
                ? 'Install Docker for Android tests, or the local Maestro CLI for iOS tests.'
                : request.flowId && !flow?.maestro?.files.length
                  ? 'This user flow has no linked Maestro test. Create its test first.'
                  : request.flowId && !target
                    ? 'This flow needs a documented iOS or Android target before running device tests.'
                    : !availableFiles.length
                      ? 'No Maestro tests were found. Create tests for the app’s user flows first.'
                      : !selectedFiles.length
                        ? 'Choose at least one Maestro test.'
                        : selectedFiles.length > 100
                          ? 'Run at most 100 Maestro tests at a time.'
                          : selectedFiles.some(
                                (file) => !availableFiles.some((item) => item.file === file),
                              )
                            ? 'A selected test file is no longer available. Choose the current tests or recreate the missing flow.'
                            : device && !devices.some((item) => item.id === device)
                              ? 'The previously selected device is unavailable. Choose a connected test device.'
                              : !device
                                ? maestro?.error ||
                                  'Create a test device below, or connect a device and refresh the list.'
                                : ''
            : doctor
              ? !profile
                ? 'This scanner is not configured. Set up QA with Codex first.'
                : !snapshot.environment?.dockerAvailable
                  ? 'Start Docker to run this scanner.'
                  : !snapshot.environment.dockerfileExists
                    ? 'The test container is not configured. Set up QA with Codex first.'
                    : ''
              : ''
  const blocker =
    setupBlocker ||
    (mode === 'maestro'
      ? appCheck?.target === appTarget
        ? appCheck.blocker
        : 'Checking the test app on this device…'
      : '')
  const choices = [
    ...actions,
    ...(snapshot?.environment?.configuration.profiles ?? [])
      .filter(
        (item) => !/react.?doctor|expo.?doctor/i.test(item.name) || mode === `check:${item.id}`,
      )
      .map((item) => ({ value: `check:${item.id}`, label: item.name })),
    ...(mode === 'maestro-test'
      ? [{ value: 'maestro-test', label: 'Create a Maestro test for this flow' }]
      : []),
  ]
  async function submit(start: boolean) {
    if (busy || !snapshot || !snapshot.status || (start && blocker)) return
    setBusy(true)
    setError('')
    try {
      if (mode === 'maestro') {
        const run = await services.flows.runMaestro(appId, {
          flowId: request.flowId ?? null,
          files: selectedFiles,
          deviceId: device,
          timeoutSeconds: Number(timeout),
        })
        await completed(appId, 'check', run.id)
      } else if (doctor && profile) {
        const run = await services.checks.start(appId, profile.id)
        await completed(appId, 'check', run.id)
      } else {
        let id = createdId
        if (!id) {
          const task = await services.tasks.create(appId, draft)
          id = task.id
          setCreatedId(id)
        }
        if (start) await services.tasks.start(appId, id)
        await completed(appId, 'task', id)
      }
      close()
    } catch (cause) {
      setError(
        repositoryError(cause, 'Could not start this QA run. Your saved work was kept. Try again.'),
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
      title={
        request.draft && mode === 'draft'
          ? request.draft.title
          : flow
            ? `Test ${flow.title}`
            : 'New QA run'
      }
      className="qa-hub-run-modal"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void submit(true)
        }}
      >
        <label className="qa-hub-field">
          App
          <Select
            aria-label="App to test"
            value={appId}
            disabled={busy || !!request.draft || !!request.flowId || !!createdId}
            options={snapshots.map((item) => ({
              value: item.app.repository.id,
              label: item.app.repository.name,
            }))}
            onValueChange={(value) => {
              setAppId(value)
              setFiles(null)
              setDeviceId(null)
              setDeviceEnvironment(null)
              setError('')
            }}
          />
        </label>
        {mode !== 'draft' && (
          <label className="qa-hub-field">
            Work
            <Select
              aria-label="QA run type"
              value={mode}
              disabled={busy || !!createdId}
              options={choices}
              onValueChange={(value) => {
                setMode(value)
                setError('')
              }}
            />
          </label>
        )}
        {mode === 'maestro' ? (
          <>
            <label className="qa-hub-field">
              Test device
              <Select
                aria-label="Maestro test device"
                value={device}
                options={
                  deviceOptions.length
                    ? deviceOptions
                    : [{ value: '', label: 'No running test device', disabled: true }]
                }
                onValueChange={setDeviceId}
                disabled={busy}
              />
            </label>
            <MaestroDeviceSetup
              key={`${appId}:${target}`}
              repositoryId={appId}
              environment={maestro}
              target={target}
              disabled={
                busy ||
                !snapshot?.status ||
                !!snapshot.status.operation ||
                !!running ||
                !!snapshot?.tasks.some((task) => task.state === 'running')
              }
              onBusy={setDeviceBusy}
              onEnvironment={(environment, id) => {
                setDeviceEnvironment(environment)
                if (id !== undefined) setDeviceId(id ?? '')
              }}
            />
            {!setupBlocker && selectedDevice && (
              <MaestroAppSetup
                key={appTarget}
                repositoryId={appId}
                deviceId={device}
                platform={selectedDevice.platform}
                files={selectedFiles}
                disabled={busy}
                onCheck={onAppCheck}
              />
            )}
            {!!visibleFiles.length && (
              <fieldset className="qa-hub-test-files">
                <legend>Maestro tests</legend>
                <div className="qa-hub-test-tools">
                  <input
                    aria-label="Find Maestro tests"
                    placeholder="Find a Maestro test…"
                    value={fileQuery}
                    onChange={(event) => setFileQuery(event.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setFiles(
                        visibleFiles
                          .filter((item) =>
                            availableFiles.some((available) => available.file === item.file),
                          )
                          .map((item) => item.file),
                      )
                    }
                    disabled={busy}
                  >
                    Select all
                  </button>
                  <button type="button" onClick={() => setFiles([])} disabled={busy}>
                    Clear
                  </button>
                </div>
                {visibleFiles
                  .filter((item) =>
                    `${item.name} ${item.file}`.toLowerCase().includes(fileQuery.toLowerCase()),
                  )
                  .map((item) => (
                    <label key={item.file}>
                      <input
                        type="checkbox"
                        checked={selectedFiles.includes(item.file)}
                        disabled={busy}
                        onChange={(event) =>
                          setFiles(
                            event.target.checked
                              ? [...selectedFiles, item.file]
                              : selectedFiles.filter((file) => file !== item.file),
                          )
                        }
                      />
                      <span>
                        <strong>{item.name}</strong>
                        <small>{item.file}</small>
                      </span>
                    </label>
                  ))}
              </fieldset>
            )}
            <label className="qa-hub-field">
              Time limit
              <Select
                aria-label="Maestro run timeout"
                value={timeout}
                options={[
                  { value: '300', label: '5 minutes' },
                  { value: '900', label: '15 minutes' },
                  { value: '1800', label: '30 minutes' },
                ]}
                onValueChange={setTimeout}
                disabled={busy}
              />
            </label>
            <p className="qa-hub-help">
              Runs on the selected local test device. Screenshots and finalized videos are collected
              with the result.
            </p>
          </>
        ) : !doctor ? (
          <>
            <p className="qa-hub-run-brief">
              {draft.summary ?? 'Codex will run this workflow and record its actual results.'}
            </p>
            <details className="qa-hub-instructions">
              <summary>Task instructions</summary>
              <pre>{draft.prompt}</pre>
            </details>
          </>
        ) : (
          <p className="qa-hub-help">
            {profile?.command || 'This scanner needs a configured check profile.'}
          </p>
        )}
        {blocker && (
          <div className="qa-hub-blocker">
            <p>{blocker}</p>
            {mode === 'maestro' &&
            (!availableFiles.length || (request.flowId && !flow?.maestro?.files.length)) ? (
              <button type="button" onClick={() => setMode('maestro-test')}>
                Create Maestro tests with Codex
              </button>
            ) : doctor && (!profile || !snapshot?.environment?.dockerfileExists) ? (
              <button type="button" onClick={() => setMode('setup')}>
                Set up with Codex
              </button>
            ) : null}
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
          {!doctor && mode !== 'maestro' && (
            <button
              type="button"
              className="qa-hub-button"
              disabled={busy || !snapshot?.status}
              onClick={() => void submit(false)}
            >
              Save for later
            </button>
          )}
          <button type="submit" className="qa-hub-primary" disabled={busy || !!blocker}>
            {deviceBusy
              ? 'Preparing device…'
              : busy
                ? 'Starting…'
                : mode === 'maestro'
                  ? 'Run Maestro'
                  : doctor
                    ? 'Run scan'
                    : createdId
                      ? 'Start saved task'
                      : 'Start task'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
