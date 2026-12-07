import { ArrowUpRight } from '@inlark/ui/icons'
import { RevenueLoading } from './RevenueResources'
import { useRevenueCat } from './runtime'
import { metricValue } from './model'
import { consolidatedMetrics, portfolioMetrics, portfolioProjectMetric } from './portfolio'

export function RevenuePortfolio() {
  const revenue = useRevenueCat()
  const projects = revenue.projects.items
  const { value: rows, busy, error } = revenue.portfolio
  const failed = rows?.filter((row) => row.error).length ?? 0
  const totals = rows ? consolidatedMetrics(rows) : []

  return (
    <>
      <div className="revenue-section-heading">
        <h2>At a glance</h2>
        <span role="status">
          {busy && rows ? 'Refreshing… · ' : ''}
          {projects.length} projects · USD
        </span>
      </div>
      {error && (
        <div role="alert" className="revenue-error">
          {error}
          <button
            className="revenue-button ml-3"
            type="button"
            disabled={busy}
            onClick={revenue.refresh}
          >
            Retry
          </button>
        </div>
      )}
      {!rows ? (
        busy ? (
          <RevenueLoading />
        ) : null
      ) : (
        <>
          {failed > 0 && (
            <div className="revenue-portfolio-notice" role="alert">
              <span>
                {rows.some((row) => row.error && row.overview)
                  ? 'Some metrics could not refresh. Saved figures are shown where available; totals may be out of date.'
                  : failed === rows.length
                    ? 'No project metrics could be loaded.'
                    : `Partial totals · ${rows.length - failed} of ${rows.length} projects loaded.`}{' '}
                Project errors are listed below.
              </span>
              <button
                className="revenue-button"
                type="button"
                disabled={busy}
                onClick={revenue.refresh}
              >
                Retry metrics
              </button>
            </div>
          )}
          <div className="revenue-metrics">
            {totals.map(({ definition, value, reporting, total }) => (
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
                {reporting < total && (
                  <span className="revenue-coverage">
                    {reporting === 0
                      ? 'Unavailable'
                      : `${reporting} of ${total} projects reporting`}
                  </span>
                )}
              </article>
            ))}
          </div>
          <div className="revenue-section-heading revenue-breakdown-heading">
            <h2>By project</h2>
            <span>Revenue · Last 28 days</span>
          </div>
          <div className="revenue-table-wrap">
            <table className="revenue-table revenue-portfolio-table">
              <thead>
                <tr>
                  <th>Project</th>
                  <th>MRR</th>
                  <th>Revenue</th>
                  <th>Subscriptions</th>
                  <th>Trials</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.project.id}>
                    <td>
                      <button
                        type="button"
                        className="revenue-project-link"
                        title={`View ${row.project.name}`}
                        onClick={() => revenue.selectProject(row.project.id)}
                      >
                        <span>{row.project.name}</span>
                        <ArrowUpRight size={13} aria-hidden />
                      </button>
                      {row.error && <span className="revenue-project-error">{row.error}</span>}
                    </td>
                    {['mrr', 'revenue', 'active_subscriptions', 'active_trials'].map((id) => {
                      const definition = portfolioMetrics.find((metric) => metric.id === id)!
                      const metric = portfolioProjectMetric(row, definition)
                      return (
                        <td key={id} className="tabular-nums">
                          {metric ? metricValue(metric, 'USD') : '—'}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="revenue-overview-footer">
            <p>
              Totals cover the projects shown above. Revenue covers the last 28 days; MRR is the
              monthly run rate. Customer and user counts are summed across projects, so the same
              person can be counted in more than one app.
            </p>
          </div>
        </>
      )}
    </>
  )
}
