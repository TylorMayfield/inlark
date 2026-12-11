import type {
  RepositoryScreen,
  RepositoryScreens as ScreenDirectory,
  RepositoryTaskDraft,
} from '@inlark/core'
import { ArrowLeft, FileImage, RefreshCw, Search } from '@inlark/ui/icons'
import { IconButton } from '@inlark/ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRepositoryCache, useRepositoryServices } from '../runtime'
import { repositoryButton, repositoryError } from '../presentation'
import { captureScreensTask } from './model'
import {
  availableScreenFilters,
  filterScreens,
  screenDevice,
  screenDeviceLabels,
  screenOrientation,
  screenOrientationLabels,
} from './screen-filters'
import { useRepositoryPreference, stringPreference } from '../useRepositoryPreference'
import './testing.css'

function ScreenImage({ repositoryId, screen }: { repositoryId: string; screen: RepositoryScreen }) {
  const services = useRepositoryServices().checks
  const [source, setSource] = useState('')
  const [error, setError] = useState('')
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let active = true
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        void services.image(repositoryId, screen.id).then(
          (value) => {
            if (active) setSource(value)
          },
          (cause) => {
            if (active)
              setError(
                repositoryError(cause, 'This capture could not be loaded. Refresh the gallery.'),
              )
          },
        )
      },
      { rootMargin: '120px' },
    )
    if (root.current) observer.observe(root.current)
    return () => {
      active = false
      observer.disconnect()
    }
  }, [repositoryId, screen.id, screen.capturedAt, services])
  return (
    <div
      ref={root}
      className="screens-image"
      style={{ aspectRatio: `${screen.width} / ${screen.height}` }}
    >
      {source ? (
        <img
          src={source}
          alt={`${screen.title}, ${screenDeviceLabels[screenDevice(screen)]}, ${screenOrientationLabels[screenOrientation(screen)]}, ${screen.theme}, ${screen.width} by ${screen.height}`}
        />
      ) : (
        <span role={error ? 'alert' : 'status'}>{error || 'Loading capture…'}</span>
      )}
    </div>
  )
}
export function RepositoryScreens({
  repositoryId,
  prepareTask,
}: {
  repositoryId: string
  prepareTask: (draft: RepositoryTaskDraft) => void
}) {
  const services = useRepositoryServices().checks
  const cache = useRepositoryCache()
  const [directory, setDirectory] = useState<ScreenDirectory | undefined>(() =>
    cache.peek(repositoryId, 'screens'),
  )
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useRepositoryPreference(
    repositoryId,
    'screen-selection',
    '',
    stringPreference,
  )
  const [query, setQuery] = useRepositoryPreference(
    repositoryId,
    'screen-search',
    '',
    stringPreference,
  )
  const [theme, setTheme] = useRepositoryPreference(
    repositoryId,
    'screen-theme',
    'all',
    stringPreference,
  )
  const [limit, setLimit] = useState(24)
  const [device, setDevice] = useRepositoryPreference(
    repositoryId,
    'screen-device',
    'all',
    stringPreference,
  )
  const [orientation, setOrientation] = useRepositoryPreference(
    repositoryId,
    'screen-orientation',
    'all',
    stringPreference,
  )
  const [revision, setRevision] = useState(0)
  const active = useRef(true)
  const refresh = useCallback(
    async (force = true) => {
      setBusy(true)
      setError('')
      try {
        if (force) await cache.invalidate(repositoryId, 'screens')
        const value = await services.screens(repositoryId)
        if (active.current) {
          setDirectory(value)
          setRevision((r) => r + 1)
        }
      } catch (cause) {
        if (active.current)
          setError(repositoryError(cause, 'Could not load screen captures. Try refreshing.'))
      } finally {
        if (active.current) setBusy(false)
      }
    },
    [repositoryId, services, cache],
  )
  useEffect(() => {
    active.current = true
    void refresh(false)
    return () => {
      active.current = false
    }
  }, [refresh])
  const screens = directory?.screens ?? []
  const current = screens.find((screen) => screen.id === selected)
  const devices = availableScreenFilters(screens, 'all').devices
  const currentDevice = devices.includes(device as (typeof devices)[number]) ? device : 'all'
  const { orientations } = availableScreenFilters(screens, currentDevice)
  const currentOrientation = orientations.includes(orientation as (typeof orientations)[number])
    ? orientation
    : 'all'
  const currentTheme = screens.some((screen) => screen.theme === theme) ? theme : 'all'
  const filtered = filterScreens(screens, {
    device: currentDevice,
    orientation: currentOrientation,
    theme: currentTheme,
    query,
  })
  return (
    <section className="screens-workspace" aria-label="Repository screen captures">
      {error && (
        <p role="alert" className="checks-error">
          {error}
          <button type="button" onClick={() => void refresh()}>
            Try again
          </button>
        </p>
      )}
      {directory?.warnings.map((warning) => (
        <p key={warning} className="checks-notice">
          {warning}
        </p>
      ))}
      {!directory && busy && (
        <div className="checks-loading" aria-label="Loading screen captures">
          <div />
          <div />
          <div />
        </div>
      )}
      {current ? (
        <div className="screens-inspector">
          <header>
            <button type="button" onClick={() => setSelected('')}>
              <ArrowLeft size={13} aria-hidden />
              All screens
            </button>
            <h3>{current.title}</h3>
            <span>
              {screenDeviceLabels[screenDevice(current)]} ·{' '}
              {screenOrientationLabels[screenOrientation(current)]} · {current.theme}
            </span>
          </header>
          <ScreenImage
            key={`${current.id}-${current.capturedAt}-${revision}`}
            repositoryId={repositoryId}
            screen={current}
          />
          <dl>
            <div>
              <dt>Route</dt>
              <dd>{current.route}</dd>
            </div>
            <div>
              <dt>Captured</dt>
              <dd title={current.file}>{new Date(current.capturedAt).toLocaleString()}</dd>
            </div>
            {current.features.length > 0 && (
              <div>
                <dt>Features</dt>
                <dd>{current.features.join(', ')}</dd>
              </div>
            )}
          </dl>
        </div>
      ) : screens.length ? (
        <>
          <div className="screens-tools">
            <label className="input-group checks-search">
              <Search size={14} aria-hidden />
              <input
                aria-label="Find a screen capture"
                placeholder="Find a screen…"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setLimit(24)
                }}
              />
            </label>
            {devices.length > 1 && (
              <select
                aria-label="Device"
                value={currentDevice}
                onChange={(e) => {
                  setDevice(e.target.value)
                  setOrientation('all')
                  setLimit(24)
                }}
              >
                <option value="all">All devices</option>
                {devices.map((value) => (
                  <option key={value} value={value}>
                    {screenDeviceLabels[value]}
                  </option>
                ))}
              </select>
            )}
            {orientations.length > 1 && (
              <select
                aria-label="Orientation"
                value={currentOrientation}
                onChange={(e) => {
                  setOrientation(e.target.value)
                  setLimit(24)
                }}
              >
                <option value="all">All orientations</option>
                {orientations.map((value) => (
                  <option key={value} value={value}>
                    {screenOrientationLabels[value]}
                  </option>
                ))}
              </select>
            )}
            {new Set(screens.map((screen) => screen.theme)).size > 1 && (
              <select
                aria-label="Theme"
                value={currentTheme}
                onChange={(e) => {
                  setTheme(e.target.value)
                  setLimit(24)
                }}
              >
                <option value="all">All themes</option>
                {[...new Set(screens.map((screen) => screen.theme))].map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            )}
            <span className="screens-tools-end" aria-live="polite">
              {filtered.length} {filtered.length === 1 ? 'screen' : 'screens'}
              <IconButton
                label="Refresh screen captures"
                disabled={busy}
                onClick={() => void refresh()}
              >
                <RefreshCw size={14} aria-hidden />
              </IconButton>
              <button
                type="button"
                className={repositoryButton}
                onClick={() => prepareTask(captureScreensTask())}
              >
                Capture again
              </button>
            </span>
          </div>
          <div className="screens-grid">
            {filtered.slice(0, limit).map((screen) => (
              <button
                type="button"
                className="screens-capture"
                key={`${screen.id}-${screen.capturedAt}-${revision}`}
                onClick={() => setSelected(screen.id)}
              >
                <ScreenImage repositoryId={repositoryId} screen={screen} />
                <span
                  className="screens-caption"
                  title={`${screen.route} · ${screen.width} × ${screen.height}`}
                >
                  <strong>{screen.title}</strong>
                  <span>
                    {screenDeviceLabels[screenDevice(screen)]}
                    <span aria-hidden> · </span>
                    {screenOrientationLabels[screenOrientation(screen)]}
                    <span aria-hidden> · </span>
                    {screen.theme}
                  </span>
                </span>
              </button>
            ))}
          </div>
          {filtered.length > limit && (
            <button
              type="button"
              className={repositoryButton + ' self-center my-5'}
              onClick={() => setLimit(limit + 24)}
            >
              Show more captures
            </button>
          )}
          {!filtered.length && (
            <p className="checks-help p-5">No screen captures match this view.</p>
          )}
        </>
      ) : (
        directory && (
          <div className="checks-empty screens-empty">
            <FileImage size={28} aria-hidden />
            <h3>No screens yet</h3>
            <p>Capture each screen of your app with sample data.</p>
            <button
              type="button"
              className={repositoryButton}
              onClick={() => prepareTask(captureScreensTask())}
            >
              Capture screens
            </button>
          </div>
        )
      )}
    </section>
  )
}
