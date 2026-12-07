import type { MaestroDeviceOutcome, MaestroEnvironment } from '@inlark/core'
import { Select } from '@inlark/ui'
import { useState } from 'react'
import { useRepositoryServices } from '../repositories/runtime'
import { repositoryError } from '../repositories/presentation'

export function MaestroDeviceSetup({
  repositoryId,
  environment,
  target,
  disabled,
  onBusy,
  onEnvironment,
}: {
  repositoryId: string
  environment: MaestroEnvironment | undefined
  target: 'ios' | 'android' | 'either' | null
  disabled: boolean
  onBusy: (busy: boolean) => void
  onEnvironment: (environment: MaestroEnvironment, deviceId?: string | null) => void
}) {
  const services = useRepositoryServices()
  const [open, setOpen] = useState(false)
  const [platform, setPlatform] = useState<'ios' | 'android'>(
    target === 'android' ? 'android' : (environment?.devicePlatforms?.[0] ?? 'android'),
  )
  const [version, setVersion] = useState('')
  const [working, setWorking] = useState<'create' | 'refresh' | null>(null)
  const [output, setOutput] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const platforms = (environment?.devicePlatforms ?? []).filter(
    (item) => target === 'either' || !target || item === target,
  )
  const selected = platforms.includes(platform) ? platform : platforms[0]
  const busy = disabled || !!working
  async function refresh() {
    if (busy) return
    setWorking('refresh')
    onBusy(true)
    setError('')
    setNotice('')
    try {
      onEnvironment(await services.flows.maestroEnvironment(repositoryId))
    } catch (cause) {
      setError(repositoryError(cause, 'Could not refresh test devices. Try again.'))
    } finally {
      setWorking(null)
      onBusy(false)
    }
  }
  async function create() {
    if (busy || !selected) return
    setWorking('create')
    onBusy(true)
    setOutput('')
    setError('')
    setNotice('')
    try {
      const result: MaestroDeviceOutcome = await services.flows.createMaestroDevice(
        repositoryId,
        { platform: selected, osVersion: version.trim() || null },
        (chunk) => setOutput((previous) => (previous + chunk).slice(-12000)),
      )
      onEnvironment(result.environment, result.error ? undefined : result.deviceId)
      if (result.error) setError(result.error)
      else {
        setNotice(
          result.deviceId
            ? selected === 'android'
              ? 'Headless device selected. It starts in the background when you run tests and closes afterward.'
              : 'Device ready and selected. Install your simulator build before running its flows.'
            : 'Device setup finished. Choose its running device above.',
        )
        setOpen(false)
      }
    } catch (cause) {
      setError(
        repositoryError(cause, 'Could not create the test device. Refresh devices and try again.'),
      )
    } finally {
      setWorking(null)
      onBusy(false)
    }
  }
  return (
    <section className="qa-maestro-devices" aria-label="Test device setup" aria-busy={!!working}>
      <div className="qa-maestro-device-actions">
        <button
          type="button"
          className="qa-maestro-device-link"
          aria-expanded={open}
          disabled={busy || !environment?.installed}
          onClick={() => {
            setOpen(!open)
            setError('')
            setNotice('')
          }}
        >
          {open ? 'Close device setup' : 'Set up test device'}
        </button>
        <button type="button" disabled={busy} onClick={() => void refresh()}>
          {working === 'refresh' ? 'Refreshing…' : 'Refresh devices'}
        </button>
      </div>
      {open && (
        <div className="qa-maestro-device-create">
          <div className="qa-maestro-device-heading">
            <strong>Test device</strong>
            <span>
              {selected === 'android' ? 'Runs quietly in the background' : 'Local iOS simulator'}
            </span>
          </div>
          {platforms.length ? (
            <>
              <div className="qa-maestro-device-options">
                <label className="qa-hub-field">
                  Platform
                  <Select
                    aria-label="New test device platform"
                    value={selected ?? ''}
                    options={platforms.map((item) => ({
                      value: item,
                      label: item === 'ios' ? 'iOS simulator' : 'Headless Android',
                    }))}
                    disabled={busy}
                    onValueChange={(value) => {
                      setPlatform(value as 'ios' | 'android')
                      setVersion('')
                      setError('')
                    }}
                  />
                </label>
                <label className="qa-hub-field">
                  {selected === 'android' ? 'Android API level' : 'iOS major version'}{' '}
                  <span>Optional</span>
                  <input
                    aria-label={selected === 'android' ? 'Android API level' : 'iOS major version'}
                    placeholder={selected === 'android' ? 'Latest installed' : 'Maestro default'}
                    value={version}
                    maxLength={3}
                    inputMode="numeric"
                    disabled={busy}
                    onChange={(event) => setVersion(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        void create()
                      }
                    }}
                  />
                </label>
              </div>
              <p className="qa-hub-help">
                {selected === 'ios'
                  ? 'Maestro chooses a runtime for the major version. Xcode and that runtime must be installed.'
                  : 'Uses an installed Android system image. Your app is built and installed automatically when the run starts.'}
              </p>
              <button
                type="button"
                className="qa-hub-button"
                disabled={busy}
                onClick={() => void create()}
              >
                {working === 'create'
                  ? selected === 'android'
                    ? 'Preparing…'
                    : 'Creating & starting…'
                  : selected === 'android'
                    ? 'Use headless device'
                    : 'Create & start device'}
              </button>
            </>
          ) : (
            <p className="qa-hub-help">
              {target === 'ios'
                ? 'iOS simulators require macOS and Xcode.'
                : 'Refresh devices to load device setup options.'}
            </p>
          )}
        </div>
      )}
      <div aria-live="polite" role="status">
        {working === 'create' && (
          <p className="qa-maestro-device-status">
            {selected === 'android'
              ? 'Preparing your headless device.'
              : 'Preparing the runtime and starting your device. This can take a few minutes.'}
          </p>
        )}
        {notice && <p className="qa-maestro-device-status">{notice}</p>}
      </div>
      {error && (
        <p className="qa-hub-error" role="alert">
          {error}
        </p>
      )}
      {output && (
        <details className="qa-maestro-device-output" open={!!error}>
          <summary>Device setup output</summary>
          <pre>{output}</pre>
        </details>
      )}
    </section>
  )
}
