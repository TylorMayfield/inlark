import type { MaestroAppStatus } from '@inlark/core'
import { useEffect, useMemo, useState } from 'react'
import { repositoryError } from '../repositories/presentation'
import { useRepositoryServices } from '../repositories/runtime'
import { maestroAppBlocker } from './maestro-apps'

export function MaestroAppSetup(props: Parameters<typeof InstalledAppSetup>[0]) {
  return props.platform === 'android' ? (
    <AutomaticAndroidBuild onCheck={props.onCheck} />
  ) : (
    <InstalledAppSetup {...props} />
  )
}

function AutomaticAndroidBuild({ onCheck }: { onCheck: (blocker: string) => void }) {
  useEffect(() => onCheck(''), [onCheck])
  return (
    <p className="qa-maestro-automatic" role="status">
      Your latest changes are built and tested in the background. Headless devices close after the
      run.
    </p>
  )
}

function InstalledAppSetup({
  repositoryId,
  deviceId,
  files,
  disabled,
  onCheck,
}: {
  repositoryId: string
  deviceId: string
  platform: 'android' | 'ios'
  files: string[]
  disabled: boolean
  onCheck: (blocker: string) => void
}) {
  const services = useRepositoryServices()
  const fileKey = JSON.stringify([...files].sort())
  const request = useMemo(
    () => ({ deviceId, files: JSON.parse(fileKey) as string[] }),
    [deviceId, fileKey],
  )
  const [status, setStatus] = useState<MaestroAppStatus | null>(null)
  const [checking, setChecking] = useState(true)
  const [refresh, setRefresh] = useState(0)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    setChecking(true)
    setError('')
    onCheck('Checking the test app on this device…')
    void services.flows.maestroApps(repositoryId, request).then(
      (value) => {
        if (!active) return
        setStatus(value)
        setChecking(false)
        onCheck(maestroAppBlocker(value))
      },
      (cause) => {
        if (!active) return
        const message = repositoryError(
          cause,
          'Could not check the installed test app. Check the device and try again.',
        )
        setChecking(false)
        setError(message)
        onCheck(message)
      },
    )
    return () => {
      active = false
    }
  }, [services, repositoryId, request, refresh, onCheck])

  return (
    <section className="qa-maestro-app" aria-label="Test app setup" aria-busy={checking}>
      <div className="qa-maestro-app-heading">
        <strong>Test app</strong>
        <span role="status">
          {checking
            ? 'Checking device…'
            : maestroAppBlocker(status ?? { apps: [], uncheckedFiles: [] })
              ? 'Build needed'
              : error
                ? 'Check needed'
                : status?.apps.length
                  ? 'Ready'
                  : 'App ID not checked'}
        </span>
      </div>
      {!!status?.apps.length && (
        <ul className="qa-maestro-app-list">
          {status.apps.map((app) => (
            <li key={app.appId}>
              <code>{app.appId}</code>
              <span className={app.installed ? '' : 'qa-maestro-app-missing'}>
                {app.installed ? 'Installed' : 'Not installed'}
              </span>
            </li>
          ))}
        </ul>
      )}
      {!!status?.uncheckedFiles.length && (
        <p className="qa-hub-help">
          Some app IDs use variables or unsupported YAML values. Maestro resolves them when the test
          runs.
        </p>
      )}
      {!!status?.apps.some((app) => !app.installed) && (
        <p className="qa-hub-help">
          Install this app’s simulator build with Xcode, then check again.
        </p>
      )}
      <button
        type="button"
        className="qa-maestro-app-refresh"
        disabled={disabled || checking}
        onClick={() => setRefresh((value) => value + 1)}
      >
        Check again
      </button>
      {error && (
        <p className="qa-hub-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
