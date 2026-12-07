import type { RevenueMetric, RevenueOverview, RevenueProject } from './contracts'
import { revenueError } from './model'
import type { RevenueCache } from './cache'

export const allRevenueProjects = '__all_projects__'

export type PortfolioProject = {
  project: RevenueProject
  overview?: RevenueOverview
  error?: string
}

/** Individual views and portfolio totals reuse the same per-project metrics. */
export async function loadCachedRevenuePortfolio(
  cache: RevenueCache,
  projects: RevenueProject[],
  overview: (projectId: string) => Promise<RevenueOverview>,
  signal?: AbortSignal,
) {
  const rows = await loadRevenuePortfolio(
    projects,
    (id) =>
      cache.client.fetchQuery({
        queryKey: cache.key('overview', id),
        queryFn: () => overview(id),
        staleTime: 0,
      }),
    signal,
  )
  return rows.map((row) =>
    row.error
      ? {
          ...row,
          overview: cache.client.getQueryData<RevenueOverview>(
            cache.key('overview', row.project.id),
          ),
        }
      : row,
  )
}

// Only additive metrics with matching units and reporting periods belong in totals.
export const portfolioMetrics = [
  {
    id: 'mrr',
    name: 'Monthly recurring revenue',
    unit: '$',
    period: 'P28D',
    description: 'Monthly run rate',
  },
  { id: 'revenue', name: 'Revenue', unit: '$', period: 'P28D', description: 'Last 28 days' },
  {
    id: 'active_subscriptions',
    name: 'Active subscriptions',
    unit: '#',
    period: 'P0D',
    description: 'Current total',
  },
  {
    id: 'active_trials',
    name: 'Active trials',
    unit: '#',
    period: 'P0D',
    description: 'Current total',
  },
  {
    id: 'new_customers',
    name: 'New customers',
    unit: '#',
    period: 'P28D',
    description: 'Sum across projects · Last 28 days',
  },
  {
    id: 'active_users',
    name: 'Active users',
    unit: '#',
    period: 'P28D',
    description: 'Sum across projects · Last 28 days',
  },
] satisfies RevenueMetricDefinition[]

type RevenueMetricDefinition = Omit<RevenueMetric, 'value'>

export function portfolioProjectMetric(
  row: PortfolioProject,
  definition: RevenueMetricDefinition,
): RevenueMetric | undefined {
  if (row.overview?.currency !== 'USD') return undefined
  return row.overview.metrics.find(
    (metric) =>
      metric.id === definition.id &&
      metric.unit === definition.unit &&
      metric.period === definition.period &&
      Number.isFinite(metric.value),
  )
}

export function consolidatedMetrics(rows: PortfolioProject[]) {
  return portfolioMetrics.map((definition) => {
    const reported = rows
      .map((row) => portfolioProjectMetric(row, definition))
      .filter((metric) => metric !== undefined)
    return {
      definition,
      value: reported.length ? reported.reduce((sum, metric) => sum + metric.value, 0) : null,
      reporting: reported.length,
      total: rows.length,
    }
  })
}

/** Fetch a portfolio with bounded concurrency; one failure never hides the other projects. */
export async function loadRevenuePortfolio(
  projects: RevenueProject[],
  overview: (projectId: string) => Promise<RevenueOverview>,
  signal?: AbortSignal,
): Promise<PortfolioProject[]> {
  const unique = [...new Map(projects.map((project) => [project.id, project])).values()]
  const rows: PortfolioProject[] = new Array(unique.length)
  let next = 0
  async function worker() {
    while (next < unique.length && !signal?.aborted) {
      const index = next++
      const project = unique[index]
      try {
        const data = await overview(project.id)
        if (data.currency !== 'USD')
          throw new Error(
            'This project returned a different currency. Refresh to request USD metrics.',
          )
        rows[index] = { project, overview: data }
      } catch (error) {
        rows[index] = { project, error: revenueError(error) }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, unique.length) }, worker))
  if (signal?.aborted) throw new Error('Portfolio loading was cancelled.')
  return rows
}
