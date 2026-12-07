import type { RevenueMetric, RevenueTab } from './contracts'

export function revenueTab(value: string | null): RevenueTab {
  return value === 'apps' || value === 'products' || value === 'customers' ? value : 'overview'
}

export function revenueDashboard(projectId: string): string {
  return `https://app.revenuecat.com/projects/${encodeURIComponent(projectId.replace(/^proj/, ''))}/overview`
}

export function metricValue(metric: RevenueMetric, currency: string): string {
  if (!Number.isFinite(metric.value)) return '—'
  if (metric.unit === '$') {
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(metric.value)
    } catch {
      return `${metric.value.toFixed(2)} ${currency}`
    }
  }
  return new Intl.NumberFormat(undefined, {
    maximumFractionDigits: metric.unit === '#' ? 0 : 2,
  }).format(metric.value)
}

export function periodLabel(period: string): string {
  return period === 'P0D' ? 'Current total' : period === 'P28D' ? 'Last 28 days' : period
}

export function storeLabel(store: string): string {
  const stores: Record<string, string> = {
    app_store: 'App Store',
    play_store: 'Google Play',
    mac_app_store: 'Mac App Store',
    stripe: 'Stripe',
    rc_billing: 'Web Billing',
    paddle: 'Paddle',
    amazon: 'Amazon',
    test_store: 'Test Store',
  }
  return stores[store] ?? store.replaceAll('_', ' ')
}

export function durationLabel(duration?: string | null): string {
  const durations: Record<string, string> = {
    P1W: 'Weekly',
    P1M: 'Monthly',
    P2M: 'Every 2 months',
    P3M: 'Quarterly',
    P6M: 'Every 6 months',
    P1Y: 'Yearly',
  }
  return duration ? (durations[duration] ?? duration) : '—'
}

export function revenueError(error: unknown): string {
  return typeof error === 'string'
    ? error
    : error instanceof Error
      ? error.message
      : 'Could not load RevenueCat. Try again.'
}
