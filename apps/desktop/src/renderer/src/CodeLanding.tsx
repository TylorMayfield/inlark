import { useMemo, type ComponentProps } from 'react'
import { ChevronRight, ShieldCheck, Terminal } from '@inlark/ui/icons'
import { CodeProjects, codeRepositories } from './CodeProjects'
import { QaWorkspace } from './qa/QaWorkspace'
import { useQaPortfolio } from './qa/useQaPortfolio'
import {
  currentEntries,
  currentIssues,
  entryNeedsAttention,
} from './repositories/testing/qa-hub-model'
import { RevenueWorkspace } from './revenuecat/RevenueWorkspace'
import { useRevenueCat } from './revenuecat/runtime'
import { consolidatedMetrics } from './revenuecat/portfolio'
import { metricValue } from './revenuecat/model'
import './code-landing.css'

export type CodeHomeView = 'overview' | 'qa' | 'revenue'
export const codeHomeView = (value: unknown): value is CodeHomeView =>
  value === 'overview' || value === 'qa' || value === 'revenue'

function CodeNavigation({
  view,
  changeView,
}: {
  view: CodeHomeView
  changeView: (view: CodeHomeView) => void
}) {
  return (
    <div className="code-landing-navigation">
      <h1>
        <Terminal size={17} aria-hidden />
        Code
      </h1>
      <nav aria-label="Code views">
        {(
          [
            { id: 'overview', label: 'Overview' },
            { id: 'qa', label: 'QA' },
            { id: 'revenue', label: 'Revenue' },
          ] as const
        ).map((item) => (
          <button
            type="button"
            key={item.id}
            aria-current={view === item.id ? 'page' : undefined}
            onClick={() => changeView(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>
    </div>
  )
}

function CodeSummary({
  projects,
  openQa,
  openRevenue,
  settings,
}: Pick<ComponentProps<typeof CodeProjects>, 'projects'> & {
  openQa: () => void
  openRevenue: () => void
  settings: () => void
}) {
  const apps = useMemo(
    () => [
      ...new Map(
        codeRepositories(projects).map(({ project, repository }) => [
          repository.id,
          { repository, projectId: project.id, projectName: project.name },
        ]),
      ).values(),
    ],
    [projects],
  )
  const qa = useQaPortfolio(apps, false)
  const issues = qa.snapshots.flatMap(currentIssues)
  const records = qa.snapshots.flatMap(currentEntries)
  const attention = records.some(entryNeedsAttention)
  const loading = qa.snapshots.some((snapshot) => snapshot.loading)
  const incomplete = qa.snapshots.some((snapshot) => snapshot.errors.length || !snapshot.status)
  const revenue = useRevenueCat()
  const totals = revenue.portfolio.value
    ? consolidatedMetrics(revenue.portfolio.value).filter((metric) =>
        ['mrr', 'revenue', 'active_subscriptions'].includes(metric.definition.id),
      )
    : []
  const partial = revenue.portfolio.value?.some((row) => row.error)
  return (
    <div className="code-landing-summary">
      <section className="code-landing-quality">
        <div className="code-landing-summary-heading">
          <h2>
            <ShieldCheck size={15} aria-hidden />
            QA
          </h2>
          <button type="button" onClick={openQa}>
            Open QA
            <ChevronRight size={12} aria-hidden />
          </button>
        </div>
        <p>
          {loading
            ? 'Loading app quality…'
            : issues.length
              ? `${issues.length} ${issues.length === 1 ? 'finding needs' : 'findings need'} review across ${apps.length} ${apps.length === 1 ? 'app' : 'apps'}`
              : incomplete
                ? 'Some QA evidence is unavailable. Open QA to review the gaps.'
                : attention
                  ? 'Some QA runs need review. Open QA to see their results.'
                  : apps.length
                    ? records.length
                      ? 'No findings in the latest recorded results.'
                      : 'No scans recorded yet.'
                    : 'Link an app to discover its user flows and run checks.'}
        </p>
      </section>
      <section className="code-landing-revenue">
        <div className="code-landing-summary-heading">
          <h2>Revenue</h2>
          <button type="button" onClick={openRevenue}>
            View revenue
            <ChevronRight size={12} aria-hidden />
          </button>
        </div>
        {revenue.checking ? (
          <p>Loading revenue…</p>
        ) : revenue.error || revenue.portfolio.error ? (
          <p role="alert">Revenue could not load. Open Revenue to retry.</p>
        ) : !revenue.connected ? (
          <p>
            <button type="button" onClick={settings}>
              Connect RevenueCat
            </button>{' '}
            to see revenue and subscriptions.
          </p>
        ) : totals.length ? (
          <>
            <dl>
              {totals.map(({ definition, value, reporting, total }) => (
                <div key={definition.id}>
                  <dt>
                    {definition.id === 'mrr'
                      ? 'MRR'
                      : definition.id === 'revenue'
                        ? 'Revenue · 28 days'
                        : 'Subscriptions'}
                  </dt>
                  <dd>
                    {value === null ? 'Unavailable' : metricValue({ ...definition, value }, 'USD')}
                    {reporting < total && (
                      <small>
                        {reporting}/{total} projects
                      </small>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
            {partial && <p>Some metrics are saved or unavailable. Totals may be out of date.</p>}
          </>
        ) : (
          <p>
            {revenue.portfolio.busy ? 'Loading app metrics…' : 'No revenue metrics recorded yet.'}
          </p>
        )}
      </section>
    </div>
  )
}

export function CodeLanding({
  view,
  changeView,
  settings,
  scopeRequest,
  scopeHandled,
  ...props
}: ComponentProps<typeof CodeProjects> & {
  view: CodeHomeView
  changeView: (view: CodeHomeView) => void
  settings: () => void
  scopeRequest?: { repositoryId: string; sequence: number }
  scopeHandled?: () => void
}) {
  if (props.active) return <CodeProjects {...props} />
  return (
    <section className="code-landing" aria-label="Code workspace">
      {view === 'overview' && (
        <header className="code-landing-header">
          <CodeNavigation view={view} changeView={changeView} />
        </header>
      )}
      {view === 'qa' ? (
        <QaWorkspace
          key={props.accountId}
          navigation={<CodeNavigation view={view} changeView={changeView} />}
          accountId={props.accountId}
          projects={props.projects}
          loading={props.loading}
          error={props.error}
          retry={props.retry}
          openCode={(location) => props.select(location ?? null)}
          scopeRequest={scopeRequest}
          scopeHandled={scopeHandled}
        />
      ) : view === 'revenue' ? (
        <RevenueWorkspace
          settings={settings}
          navigation={<CodeNavigation view={view} changeView={changeView} />}
        />
      ) : (
        <CodeProjects
          {...props}
          landingSummary={
            <CodeSummary
              projects={props.projects}
              openQa={() => changeView('qa')}
              openRevenue={() => changeView('revenue')}
              settings={settings}
            />
          }
        />
      )}
    </section>
  )
}
