import { useState, type ReactNode } from 'react'
import { ExternalLink, RefreshCw } from '@inlark/ui/icons'
import { Select } from '@inlark/ui'
import { useRevenueResource } from './cache-runtime'
import { RevenueIcon } from './RevenueIcon'
import { useRevenueCat } from './runtime'
import { metricValue, periodLabel, revenueDashboard, revenueError } from './model'
import { RevenueApps, RevenueLoading, RevenueProducts } from './RevenueResources'
import { RevenueCustomers } from './RevenueCustomers'
import { RevenuePortfolio } from './RevenuePortfolio'
import { allRevenueProjects } from './portfolio'
import { revenueTabs } from './RevenueSidebar'
import './revenuecat.css'

function RevenueOverview({ projectId }: { projectId: string }) {
  const { services, cache } = useRevenueCat()
  const result = useRevenueResource(
    cache.key('overview', projectId),
    () => services.overview(projectId),
    false,
  )
  return (
    <>
      {result.error && (
        <div className="revenue-error" role="alert">
          {result.error}
          <button
            className="revenue-button ml-3"
            type="button"
            onClick={result.reload}
            disabled={result.busy}
          >
            Retry
          </button>
        </div>
      )}
      {!result.value && !result.error ? (
        <RevenueLoading />
      ) : (
        result.value && (
          <>
            <div className="revenue-section-heading">
              <h2>At a glance</h2>
              <span
                role="status"
                title={`Last updated ${new Date(result.updatedAt).toLocaleString()}`}
              >
                {result.busy ? 'Refreshing… · ' : ''}
                {result.value.currency}
              </span>
            </div>
            <div className="revenue-metrics">
              {result.value.metrics.map((metric) => (
                <article className="revenue-metric" key={metric.id} title={metric.description}>
                  <h3>{metric.id === 'mrr' ? 'Monthly recurring revenue' : metric.name}</h3>
                  <strong>{metricValue(metric, result.value!.currency)}</strong>
                  <p>{metric.id === 'mrr' ? 'Monthly run rate' : periodLabel(metric.period)}</p>
                </article>
              ))}
            </div>
            {!result.value.metrics.length && (
              <p className="revenue-empty">RevenueCat has no metrics for this project yet.</p>
            )}
            <div className="revenue-overview-footer">
              <span className="revenue-live-dot" aria-hidden />
              <p>
                Overview metrics from RevenueCat. Revenue and customer activity cover the last 28
                days; subscription and trial counts are current totals.
              </p>
            </div>
          </>
        )
      )}
    </>
  )
}

export function RevenueWorkspace({ settings, navigation }: { settings: () => void; navigation?: ReactNode }) {
  const revenue = useRevenueCat()
  const [error, setError] = useState('')
  const project = revenue.project
  const identity = JSON.stringify([revenue.revision, revenue.selectedScope, revenue.tab])
  const descriptions = {
    overview: 'A clear view of how your app is doing.',
    apps: 'The stores and platforms behind this project.',
    products: 'Your subscriptions and one-time purchases.',
    customers: 'Find a customer. Understand their subscription.',
  }
  return (
    <section className="revenue-workspace" aria-label="Revenue workspace">
      <header className="revenue-header">
        <div className="flex min-w-0 items-center gap-2.5">
          {navigation ?? <><RevenueIcon size={18} aria-hidden className="text-muted" /><h1>Revenue</h1></>}
          <span className="revenue-header-divider" />
          {revenue.projects.items.length > 0 ? (
            <Select
              aria-label="RevenueCat project"
              className="max-w-64 border-transparent bg-transparent text-xs"
              value={revenue.selectedScope}
              onValueChange={revenue.selectProject}
              options={[
                { value: allRevenueProjects, label: 'All projects' },
                ...revenue.projects.items.map((project) => ({
                  value: project.id,
                  label: project.name,
                })),
              ]}
            />
          ) : (
            <span className="text-xs text-muted">RevenueCat</span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {revenue.connected && (
            <button
              className="revenue-button"
              title="Refresh RevenueCat view and projects"
              aria-label="Refresh RevenueCat view"
              type="button"
              disabled={revenue.projects.busy || revenue.portfolio.busy}
              onClick={revenue.refresh}
            >
              <RefreshCw size={14} aria-hidden />
            </button>
          )}
          {revenue.projects.next && (
            <button
              className="revenue-button"
              type="button"
              disabled={revenue.projects.busy}
              onClick={() => void revenue.projects.more()}
            >
              {revenue.projects.busy ? 'Loading projects…' : 'More projects'}
            </button>
          )}
          {revenue.projects.items.length > 0 && (
            <>
              <button
                className="revenue-button"
                type="button"
                onClick={() =>
                  void revenue.services
                    .open(project ? revenueDashboard(project.id) : 'https://app.revenuecat.com')
                    .catch((error) => setError(revenueError(error)))
                }
              >
                <ExternalLink size={13} aria-hidden />
                <span className="max-[700px]:hidden">Open RevenueCat</span>
              </button>
            </>
          )}
        </div>
      </header>
      <div className="revenue-scroll">
        {error && (
          <div className="revenue-error" role="alert">
            {error}
          </div>
        )}
        {revenue.checking ? (
          <RevenueLoading />
        ) : revenue.error ? (
          <div className="revenue-error" role="alert">
            {revenue.error}
            <button className="revenue-button ml-3" type="button" onClick={revenue.retryConnection}>
              Retry
            </button>
          </div>
        ) : !revenue.connected ? (
          <div className="revenue-welcome">
            <span className="revenue-welcome-icon">
              <RevenueIcon size={32} aria-hidden />
            </span>
            <span className="revenue-eyebrow">REVENUECAT</span>
            <h2>Your apps. The bigger picture.</h2>
            <p>
              Revenue, subscribers, and the products behind them.
              <br />
              All together in your workspace.
            </p>
            <button
              className="revenue-button revenue-primary mt-6"
              type="button"
              onClick={settings}
            >
              Connect RevenueCat
            </button>
            <div className="revenue-welcome-features">
              <span>Revenue & MRR</span>
              <span>Apps & products</span>
              <span>Subscription lookup</span>
            </div>
          </div>
        ) : (
          <>
            {revenue.projects.error && (
              <div className="revenue-error" role="alert">
                {revenue.projects.error}
                <button
                  className="revenue-button ml-3"
                  type="button"
                  disabled={revenue.projects.busy}
                  onClick={revenue.projects.retry}
                >
                  Retry
                </button>
                <button className="revenue-button ml-2" type="button" onClick={settings}>
                  Connection settings
                </button>
              </div>
            )}
            {!revenue.projects.items.length ? (
              revenue.projects.busy ? (
                <RevenueLoading />
              ) : (
                !revenue.projects.error && (
                  <div className="revenue-empty">
                    <p>
                      {revenue.projects.next
                        ? 'Choose a project in the sidebar.'
                        : 'No accessible RevenueCat projects.'}
                    </p>
                    <button className="revenue-button mt-4" type="button" onClick={settings}>
                      Connection settings
                    </button>
                  </div>
                )
              )
            ) : (
              <div className="revenue-content">
                <div className="revenue-page-title">
                  <span className="revenue-eyebrow">
                    {revenue.allProjects ? 'All projects' : project?.name}
                  </span>
                  <h2>
                    {revenue.allProjects
                      ? 'Portfolio overview'
                      : revenueTabs.find((tab) => tab.id === revenue.tab)?.label}
                  </h2>
                  <p>
                    {revenue.allProjects
                      ? 'Your apps, together. Revenue and subscriptions across your portfolio.'
                      : descriptions[revenue.tab]}
                  </p>
                </div>
                {!revenue.allProjects && (
                  <nav className="revenue-tabs" aria-label="Revenue views">
                    {revenueTabs.map(({ id, label }) => (
                      <button
                        type="button"
                        key={id}
                        aria-current={revenue.tab === id ? 'page' : undefined}
                        onClick={() => revenue.selectTab(id)}
                      >
                        {label}
                      </button>
                    ))}
                  </nav>
                )}
                <div
                  key={identity}
                  className={revenue.allProjects ? 'revenue-portfolio-body' : undefined}
                >
                  {revenue.allProjects ? (
                    <RevenuePortfolio />
                  ) : (
                    project && (
                      <>
                        {revenue.tab === 'overview' && <RevenueOverview projectId={project.id} />}
                        {revenue.tab === 'apps' && <RevenueApps projectId={project.id} />}
                        {revenue.tab === 'products' && <RevenueProducts projectId={project.id} />}
                        {revenue.tab === 'customers' && <RevenueCustomers projectId={project.id} />}
                      </>
                    )
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  )
}
