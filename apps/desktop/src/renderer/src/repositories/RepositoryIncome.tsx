import { useOptionalRevenueCat } from '../revenuecat/runtime'
import { metricValue } from '../revenuecat/model'
import {
  consolidatedMetrics,
  portfolioMetrics,
  portfolioProjectMetric,
} from '../revenuecat/portfolio'
import { repositoryButton } from './presentation'
import '../revenuecat/revenuecat.css'

const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '')

/** Income for the RevenueCat project named like this repository, else totals across projects. */
export function RepositoryIncome({
  repositoryName,
  openRevenue,
}: {
  repositoryName: string
  openRevenue?: () => void
}) {
  const revenue = useOptionalRevenueCat()
  const link = (
    <button
      type="button"
      className={repositoryButton + ' bg-primary-solid text-white'}
      onClick={openRevenue}
    >
      Open revenue
    </button>
  )
  if (!revenue || revenue.checking || !revenue.connected) {
    return (
      <div className="repo-tab-content repo-stage-empty">
        <h2>Income</h2>
        <p>
          {revenue?.checking
            ? 'Checking your RevenueCat connection…'
            : 'Connect RevenueCat to see what this app earns.'}
        </p>
        {!revenue?.checking && link}
      </div>
    )
  }
  const rows = revenue.portfolio.value
  const match = rows?.find((row) => normalize(row.project.name) === normalize(repositoryName))
  const shown = match ? [match] : (rows ?? [])
  const metrics = match
    ? portfolioMetrics.slice(0, 4).map((definition) => ({
        definition,
        value: portfolioProjectMetric(match, definition)?.value ?? null,
      }))
    : consolidatedMetrics(shown)
        .slice(0, 4)
        .map(({ definition, value }) => ({ definition, value }))
  return (
    <div className="repo-tab-content" style={{ padding: 24, overflow: 'auto' }}>
      <div className="revenue-section-heading">
        <h2>{match ? match.project.name : 'All projects'}</h2>
        <span role="status">{revenue.portfolio.busy && rows ? 'Refreshing… · ' : ''}USD</span>
      </div>
      {!rows ? (
        <p className="revenue-empty">
          {revenue.portfolio.error ??
            (revenue.portfolio.busy ? 'Loading income…' : 'No income yet.')}
        </p>
      ) : (
        <>
          <div className="revenue-metrics">
            {metrics.map(({ definition, value }) => (
              <article
                key={definition.id}
                className="revenue-metric"
                title={definition.description}
              >
                <h3>{definition.name}</h3>
                <strong>
                  {value === null ? '—' : metricValue({ ...definition, value }, 'USD')}
                </strong>
                <p>{definition.description}</p>
              </article>
            ))}
          </div>
          {!match && (
            <div className="revenue-overview-footer">
              <p>
                No RevenueCat project is named “{repositoryName}”, so these are totals across all
                projects.
              </p>
            </div>
          )}
        </>
      )}
      <div style={{ marginTop: 16 }}>{link}</div>
    </div>
  )
}
