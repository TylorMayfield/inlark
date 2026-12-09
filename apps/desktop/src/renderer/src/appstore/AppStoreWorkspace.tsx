import { useState, type ReactNode } from 'react'
import { ExternalLink } from '@inlark/ui/icons'
import { SegmentedControl } from '../SegmentedControl'
import { AppStoreIcon } from './AppStoreIcon'
import {
  allApps,
  appStoreLink,
  currentVersions,
  loadForApps,
  needsAttention,
  platformLabel,
  stateLabel,
  storeDate,
  storeError,
  storeTab,
  storeTabs,
  versionState,
  type AppResult,
  type StoreTab,
} from './model'
import {
  appStoreServices,
  type AppStoreServices,
  type StoreApp,
  type StoreBuild,
  type StoreReview,
  type StoreVersion,
} from './services'
import { useStoreConnection, useStoreResource } from './useAppStore'
import '../revenuecat/revenuecat.css'
import './appstore.css'

function remembered(key: string) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* Session navigation remains usable. */
  }
}

export function AppStoreWorkspace({
  settings,
  services = appStoreServices,
}: {
  settings: () => void
  services?: AppStoreServices
}) {
  const connection = useStoreConnection(services)
  const connected = connection.value === true
  const apps = useStoreResource(services, connected ? 'apps' : '', () => allApps(services.apps))
  const [tab, setTab] = useState(() => storeTab(remembered('appstore-tab')))
  const [savedApp, setApp] = useState(() => remembered('appstore-app') ?? '')
  const [linkError, setLinkError] = useState('')
  const app = apps.value?.find((item) => item.id === savedApp)
  const shown = app ? [app] : (apps.value ?? [])
  const key = connected && shown.length ? `${tab}:${shown.map((item) => item.id).join()}` : ''
  const data = useStoreResource(services, key, (cancelled) => {
    const load: (id: string) => Promise<unknown[]> =
      tab === 'releases'
        ? services.versions
        : tab === 'reviews'
          ? services.reviews
          : services.builds
    return loadForApps(shown, load, cancelled)
  })
  const open = (url: string) => {
    setLinkError('')
    void services.open(url).catch((error) => setLinkError(storeError(error)))
  }
  const selectApp = (id: string) => {
    setApp(id)
    remember('appstore-app', id)
  }
  const failed = (data.value as AppResult<unknown>[] | undefined)?.filter((result) => result.error)
  const error = connection.error ?? apps.error ?? data.error

  return (
    <section className="revenue-workspace" aria-label="App Store workspace">
      <header className="revenue-header">
        <div className="flex min-w-0 items-center gap-2">
          <h1>App Store</h1>
          {connected && Boolean(apps.value?.length) && (
            <select
              aria-label="App"
              className="appstore-select"
              value={app?.id ?? ''}
              onChange={(event) => selectApp(event.target.value)}
            >
              <option value="">All apps</option>
              {apps.value!.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          )}
        </div>
        {connected && (
          <div className="flex items-center gap-2">
            <SegmentedControl<StoreTab>
              label="App Store view"
              size="small"
              value={tab}
              options={storeTabs.map(({ id, label }) => ({ value: id, label }))}
              onChange={(value) => {
                setTab(value)
                remember('appstore-tab', value)
              }}
            />
            <button
              type="button"
              className="revenue-button"
              disabled={apps.busy || data.busy}
              onClick={() => {
                apps.reload()
                data.reload()
              }}
            >
              {apps.busy || data.busy ? 'Refreshing…' : 'Refresh'}
            </button>
            <button
              type="button"
              className="revenue-button"
              aria-label="Open App Store Connect"
              title="Open App Store Connect"
              onClick={() => open(appStoreLink(app?.id))}
            >
              <ExternalLink size={13} aria-hidden />
            </button>
          </div>
        )}
      </header>
      <div className="revenue-scroll appstore-scroll">
        {linkError && (
          <div className="revenue-error" role="alert">
            {linkError}
          </div>
        )}
        {error && (
          <div className="revenue-error" role="alert">
            {error}
            <button type="button" className="revenue-button ml-3" onClick={settings}>
              Check settings
            </button>
          </div>
        )}
        {Boolean(failed?.length) && (
          <div className="revenue-error" role="alert">
            {failed!.length === 1
              ? `${failed![0]!.app.name} could not be loaded. `
              : `${failed!.length} apps could not be loaded. `}
            {failed![0]!.error}
          </div>
        )}
        {!services.available ? (
          <p className="revenue-empty">Open the desktop app to connect App Store Connect.</p>
        ) : connection.value === false ? (
          <div className="revenue-welcome">
            <span className="revenue-welcome-icon">
              <AppStoreIcon size={32} aria-hidden />
            </span>
            <h2>Follow every release</h2>
            <p>Review status, customer reviews, and TestFlight builds for your apps.</p>
            <button
              type="button"
              className="revenue-button revenue-primary mt-6"
              onClick={settings}
            >
              Connect App Store Connect
            </button>
          </div>
        ) : apps.value && !apps.value.length ? (
          <p className="revenue-empty">This key can’t see any apps.</p>
        ) : !data.value ? (
          !error && (
            <p className="revenue-empty" role="status">
              Loading…
            </p>
          )
        ) : tab === 'releases' ? (
          <Releases results={data.value as AppResult<StoreVersion>[]} open={open} />
        ) : tab === 'reviews' ? (
          <Reviews results={data.value as AppResult<StoreReview>[]} />
        ) : (
          <Builds results={data.value as AppResult<StoreBuild>[]} />
        )}
      </div>
    </section>
  )
}

const flatten = <T,>(results: AppResult<T>[]) =>
  results.flatMap((result) => (result.items ?? []).map((item) => ({ app: result.app, item })))

function Table({ headings, children }: { headings: string[]; children: ReactNode }) {
  return (
    <div className="revenue-table-wrap appstore-content">
      <table className="revenue-table">
        <thead>
          <tr>
            {headings.map((heading) => (
              <th key={heading}>{heading}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

const AppName = ({ app }: { app: StoreApp }) => (
  <>
    <strong className="appstore-name">{app.name}</strong>
    <span className="revenue-identifier">{app.bundleId}</span>
  </>
)

function Releases({
  results,
  open,
}: {
  results: AppResult<StoreVersion>[]
  open: (url: string) => void
}) {
  const rows = flatten(
    results.map((result) => ({
      ...result,
      items: result.items && currentVersions(result.items),
    })),
  ).sort(
    (a, b) =>
      Number(needsAttention(versionState(b.item))) - Number(needsAttention(versionState(a.item))),
  )
  if (!rows.length) return <p className="revenue-empty">No App Store versions yet.</p>
  return (
    <Table headings={['App', 'Version', 'Platform', 'Status', 'Created']}>
      {rows.map(({ app, item }) => (
        <tr key={item.id}>
          <td>
            <button
              type="button"
              className="revenue-project-link"
              title="Open in App Store Connect"
              onClick={() => open(appStoreLink(app.id))}
            >
              <AppName app={app} />
            </button>
          </td>
          <td>{item.versionString ?? '—'}</td>
          <td>{platformLabel(item.platform)}</td>
          <td>
            <span
              className={`revenue-badge ${needsAttention(versionState(item)) ? 'appstore-attention' : ''}`}
            >
              {stateLabel(versionState(item))}
            </span>
          </td>
          <td>{storeDate(item.createdDate)}</td>
        </tr>
      ))}
    </Table>
  )
}

function Reviews({ results }: { results: AppResult<StoreReview>[] }) {
  const rows = flatten(results).sort(
    (a, b) => Date.parse(b.item.createdDate ?? '') - Date.parse(a.item.createdDate ?? '') || 0,
  )
  if (!rows.length) return <p className="revenue-empty">No written reviews yet.</p>
  return (
    <ul className="appstore-reviews appstore-content">
      {rows.map(({ app, item }) => (
        <li key={item.id}>
          <div className="appstore-review-heading">
            <span aria-label={`${item.rating} out of 5 stars`} className="appstore-stars">
              {'★'.repeat(item.rating)}
              <i>{'★'.repeat(Math.max(0, 5 - item.rating))}</i>
            </span>
            <strong className="appstore-name">{item.title}</strong>
            <time>{storeDate(item.createdDate)}</time>
          </div>
          <p>{item.body}</p>
          <span className="revenue-identifier">
            {[app.name, item.reviewerNickname, item.territory].filter(Boolean).join(' · ')}
          </span>
        </li>
      ))}
    </ul>
  )
}

function Builds({ results }: { results: AppResult<StoreBuild>[] }) {
  const rows = flatten(results).sort(
    (a, b) => Date.parse(b.item.uploadedDate ?? '') - Date.parse(a.item.uploadedDate ?? '') || 0,
  )
  if (!rows.length) return <p className="revenue-empty">No TestFlight builds yet.</p>
  return (
    <Table headings={['App', 'Build', 'Status', 'Uploaded', 'Expires']}>
      {rows.map(({ app, item }) => (
        <tr key={item.id}>
          <td>
            <AppName app={app} />
          </td>
          <td>{item.version ?? '—'}</td>
          <td>
            <span
              className={`revenue-badge ${/FAILED|INVALID/.test(item.processingState ?? '') ? 'appstore-attention' : ''}`}
            >
              {item.expired
                ? 'Expired'
                : item.processingState === 'VALID'
                  ? 'Ready'
                  : stateLabel(item.processingState)}
            </span>
          </td>
          <td>{storeDate(item.uploadedDate)}</td>
          <td>{storeDate(item.expirationDate)}</td>
        </tr>
      ))}
    </Table>
  )
}
