import type { RevenueCatServices } from './contracts'

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>

export function createRevenueCatServices(invoke: Invoke, available: boolean): RevenueCatServices {
  return {
    available,
    connected: () => invoke('revenuecat_connected'),
    connect: (token) => invoke('revenuecat_connect', { token }),
    disconnect: () => invoke('revenuecat_disconnect'),
    projects: (cursor) => invoke('revenuecat_projects', { cursor }),
    overview: (projectId) => invoke('revenuecat_overview', { projectId }),
    apps: (projectId, cursor) => invoke('revenuecat_apps', { projectId, cursor }),
    products: (projectId, cursor) => invoke('revenuecat_products', { projectId, cursor }),
    customers: (projectId, search, cursor) =>
      invoke('revenuecat_customers', { projectId, search, cursor }),
    subscriptions: (projectId, customerId, cursor) =>
      invoke('revenuecat_subscriptions', { projectId, customerId, cursor }),
    open: (url) => invoke('open_mail_link', { url }),
  }
}
