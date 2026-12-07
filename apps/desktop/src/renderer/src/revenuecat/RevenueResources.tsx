import type { ReactNode } from 'react'
import { LoadingState } from '../LoadingStates'
import type { RevenuePage } from './contracts'
import { useRevenuePage } from './useRevenuePage'
import { useRevenueCat } from './runtime'
import { durationLabel, storeLabel } from './model'

export function RevenueLoading() {
  return (
    <LoadingState label="Loading RevenueCat" className="p-6">
      <div className="grid grid-cols-2 gap-5">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="grid gap-5 rounded-lg border border-border-strong p-6">
            <i className="loading-line w-24" />
            <i className="loading-line h-7 w-36" />
          </div>
        ))}
      </div>
    </LoadingState>
  )
}

export function RevenueList<T extends { id: string }>({
  resourceKey,
  load,
  children,
  empty,
}: {
  resourceKey: readonly unknown[]
  load: (cursor?: string) => Promise<RevenuePage<T>>
  children: (items: T[]) => ReactNode
  empty: string
}) {
  const page = useRevenuePage(resourceKey, load)
  return (
    <>
      {page.error && (
        <div className="revenue-error" role="alert">
          {page.error}
          <button
            type="button"
            className="revenue-button ml-3"
            disabled={page.busy}
            onClick={page.retry}
          >
            Retry
          </button>
        </div>
      )}
      {page.busy && !page.checkedAt ? (
        <RevenueLoading />
      ) : page.items.length ? (
        children(page.items)
      ) : (
        !page.error && <p className="revenue-empty">{empty}</p>
      )}
      {page.next && (
        <div className="flex justify-center py-5">
          <button
            type="button"
            className="revenue-button"
            disabled={page.busy}
            onClick={() => void page.more()}
          >
            {page.busy ? 'Loading…' : 'Load more'}
          </button>
        </div>
      )}
    </>
  )
}

export function RevenueApps({ projectId }: { projectId: string }) {
  const { services, cache } = useRevenueCat()
  return (
    <RevenueList
      resourceKey={cache.key('apps', projectId)}
      load={(cursor) => services.apps(projectId, cursor)}
      empty="No apps in this project yet."
    >
      {(apps) => (
        <div className="revenue-apps">
          {apps.map((app) => (
            <article key={app.id} className="revenue-app">
              <span className="revenue-app-mark" aria-hidden>
                {app.name.slice(0, 1)}
              </span>
              <div>
                <h3>{app.name}</h3>
                <p>{storeLabel(app.type)}</p>
                <span className="revenue-identifier">{app.id}</span>
              </div>
            </article>
          ))}
        </div>
      )}
    </RevenueList>
  )
}

export function RevenueProducts({ projectId }: { projectId: string }) {
  const { services, cache } = useRevenueCat()
  return (
    <RevenueList
      resourceKey={cache.key('products', projectId)}
      load={(cursor) => services.products(projectId, cursor)}
      empty="No products in this project yet."
    >
      {(products) => (
        <div className="revenue-table-wrap">
          <table className="revenue-table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Type</th>
                <th>Duration</th>
                <th>State</th>
              </tr>
            </thead>
            <tbody>
              {products.map((product) => (
                <tr key={product.id}>
                  <td>
                    <strong>{product.display_name || product.store_identifier}</strong>
                    <span className="revenue-identifier">{product.store_identifier}</span>
                    <span className="revenue-identifier">App · {product.app_id}</span>
                  </td>
                  <td>
                    {product.type === 'subscription'
                      ? 'Subscription'
                      : product.type.replaceAll('_', ' ')}
                  </td>
                  <td>
                    {product.type === 'subscription'
                      ? durationLabel(product.subscription?.duration)
                      : 'One-time'}
                  </td>
                  <td>
                    <span className="revenue-badge">{product.state ?? '—'}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </RevenueList>
  )
}
