import { useRevenueCat } from './runtime'

/** Only native-reported key category and confirmed directory results; never secret material. */
export function RevenueConnectionDetails({ settings }: { settings?: () => void }) {
  const revenue = useRevenueCat()
  const projects = revenue.projects
  if (!revenue.connected) return null
  return (
    <section
      aria-label="RevenueCat connection details"
      className="rounded-lg border border-border-strong bg-surface/40 p-4 text-xs"
    >
      <h3 className="mb-3 font-medium text-strong">Connection details</h3>
      {projects.checkedAt ? (
        <>
          <dl className="flex flex-wrap gap-x-8 gap-y-3">
            <div>
              <dt className="text-faint">Saved key</dt>
              <dd className="mt-1 text-strong">
                {projects.keyKind === 'developer'
                  ? 'Developer API key'
                  : projects.keyKind === 'project-secret'
                    ? 'Project secret key'
                    : 'Native update needed'}
              </dd>
            </div>
            <div>
              <dt className="text-faint">
                {projects.error
                  ? 'Projects at last successful check'
                  : 'Projects returned by RevenueCat'}
              </dt>
              <dd className="mt-1 text-strong">{projects.items.length}</dd>
            </div>
            <div>
              <dt className="text-faint">Last successful check</dt>
              <dd className="mt-1 text-strong">
                {new Date(projects.checkedAt).toLocaleTimeString()}
                {projects.busy ? ' · Refreshing…' : ''}
              </dd>
            </div>
          </dl>
          {!projects.keyKind ? (
            <p className="mt-3 text-muted">
              Restart inlark to load the updated native connection details.
            </p>
          ) : projects.keyKind === 'project-secret' ? (
            <p className="mt-3 text-muted">
              The saved key is limited to one project. Update it with a developer API key to access
              multiple projects.
            </p>
          ) : projects.items.length === 1 ? (
            <p className="mt-3 text-muted">
              RevenueCat returned one project for this saved developer key after checking every
              page.
            </p>
          ) : null}
        </>
      ) : (
        <p className="text-muted">
          {projects.busy ? 'Checking project access…' : 'No successful project check yet.'}
        </p>
      )}
      {projects.error && (
        <p role="alert" className="mt-3 text-danger">
          Project access check failed. {projects.error}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          className="revenue-button"
          type="button"
          disabled={projects.busy}
          onClick={projects.error ? projects.retry : revenue.refreshProjects}
        >
          {projects.busy
            ? 'Checking…'
            : projects.error
              ? 'Retry project check'
              : 'Check project access'}
        </button>
        {settings && (
          <button className="revenue-button" type="button" onClick={settings}>
            Connection settings
          </button>
        )}
      </div>
    </section>
  )
}
