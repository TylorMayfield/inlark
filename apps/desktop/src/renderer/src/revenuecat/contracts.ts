export type RevenueProject = { id: string; name: string }
export type RevenueApp = { id: string; name: string; type: string }
export type RevenueProduct = {
  id: string
  app_id: string
  store_identifier: string
  display_name: string | null
  type: string
  state: string | null
  subscription: { duration: string | null; trial_duration: string | null } | null
}
export type RevenueMetric = {
  id: string
  name: string
  description: string
  unit: string
  period: string
  value: number
}
export type RevenueOverview = { currency: string; metrics: RevenueMetric[] }
export type RevenueCustomer = {
  id: string
  last_seen_country: string | null
  last_seen_platform: string | null
}
export type RevenueSubscription = {
  id: string
  product_id: string
  status: string
  gives_access: boolean
  auto_renewal_status: string
  environment: string
  store: string
  current_period_ends_at: number | null
}
export type RevenueKeyKind = 'developer' | 'project-secret'
export type RevenuePage<T> = { items: T[]; nextCursor: string | null; keyKind?: RevenueKeyKind }
export type RevenueTab = 'overview' | 'apps' | 'products' | 'customers'

export interface RevenueCatServices {
  available: boolean
  connected(): Promise<boolean>
  connect(token: string): Promise<void>
  disconnect(): Promise<void>
  projects(cursor?: string): Promise<RevenuePage<RevenueProject>>
  overview(projectId: string): Promise<RevenueOverview>
  apps(projectId: string, cursor?: string): Promise<RevenuePage<RevenueApp>>
  products(projectId: string, cursor?: string): Promise<RevenuePage<RevenueProduct>>
  customers(
    projectId: string,
    search: string,
    cursor?: string,
  ): Promise<RevenuePage<RevenueCustomer>>
  subscriptions(
    projectId: string,
    customerId: string,
    cursor?: string,
  ): Promise<RevenuePage<RevenueSubscription>>
  open(url: string): Promise<void>
}
