import { useState } from 'react'
import { Search, ChevronLeft } from '@inlark/ui/icons'
import { RevenueList } from './RevenueResources'
import { useRevenueCat } from './runtime'
import { storeLabel } from './model'

export function RevenueCustomers({ projectId }: { projectId: string }) {
  const { services, cache } = useRevenueCat()
  const [draft, setDraft] = useState('')
  const [search, setSearch] = useState('')
  const [customer, setCustomer] = useState('')
  return (
    <div className="revenue-customers">
      <form
        className="revenue-customer-search"
        onSubmit={(event) => {
          event.preventDefault()
          if (!draft.trim()) return
          const next = draft.trim()
          if (next === search)
            void cache.client.invalidateQueries({
              queryKey: cache.key('customers', projectId, next),
            })
          setSearch(next)
          setCustomer('')
        }}
      >
        <label htmlFor="revenue-customer">Find a subscriber</label>
        <div className="flex gap-2">
          <div className="input-group min-w-0 flex-1">
            <Search size={15} aria-hidden />
            <input
              id="revenue-customer"
              value={draft}
              maxLength={2048}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Email, app user ID, or transaction ID"
            />
          </div>
          <button className="revenue-button" type="submit" disabled={!draft.trim()}>
            Search
          </button>
        </div>
        <p>Use an exact email address or customer identifier.</p>
      </form>
      {customer ? (
        <section aria-label="Customer subscriptions" className="mt-6">
          <button className="revenue-button mb-4" type="button" onClick={() => setCustomer('')}>
            <ChevronLeft size={14} aria-hidden /> Search results
          </button>
          <h3 className="mb-4 break-all text-sm font-medium text-strong">{customer}</h3>
          <RevenueList
            resourceKey={cache.key('subscriptions', projectId, customer)}
            load={(cursor) => services.subscriptions(projectId, customer, cursor)}
            empty="This customer has no subscriptions."
          >
            {(subscriptions) => (
              <div className="revenue-table-wrap">
                <table className="revenue-table">
                  <thead>
                    <tr>
                      <th>Subscription</th>
                      <th>Access</th>
                      <th>Renewal</th>
                      <th>Period ends</th>
                    </tr>
                  </thead>
                  <tbody>
                    {subscriptions.map((subscription) => (
                      <tr key={subscription.id}>
                        <td>
                          <strong>{subscription.status.replaceAll('_', ' ')}</strong>
                          <span className="revenue-identifier">{subscription.product_id}</span>
                          <span className="revenue-identifier">
                            {storeLabel(subscription.store)} ·{' '}
                            {subscription.environment === 'sandbox'
                              ? 'Sandbox'
                              : subscription.environment === 'production'
                                ? 'Production'
                                : subscription.environment}
                          </span>
                        </td>
                        <td>
                          <span
                            className={`revenue-badge ${subscription.gives_access ? 'revenue-access' : ''}`}
                          >
                            {subscription.gives_access ? 'Has access' : 'No access'}
                          </span>
                        </td>
                        <td>{subscription.auto_renewal_status.replaceAll('_', ' ')}</td>
                        <td>
                          {subscription.current_period_ends_at === null
                            ? '—'
                            : new Date(subscription.current_period_ends_at).toLocaleDateString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </RevenueList>
        </section>
      ) : search ? (
        <RevenueList
          resourceKey={cache.key('customers', projectId, search)}
          load={(cursor) => services.customers(projectId, search, cursor)}
          empty="No matching customers. Check the identifier and project."
        >
          {(customers) => (
            <div className="mt-6 grid gap-2">
              {customers.map((customer) => (
                <button
                  type="button"
                  key={customer.id}
                  className="revenue-customer-row"
                  onClick={() => setCustomer(customer.id)}
                >
                  <span className="min-w-0">
                    <strong className="block break-all font-medium">{customer.id}</strong>
                    <span className="mt-1 block text-xs text-muted">
                      {[customer.last_seen_platform, customer.last_seen_country]
                        .filter(Boolean)
                        .join(' · ') || 'Customer'}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-muted">View subscriptions →</span>
                </button>
              ))}
            </div>
          )}
        </RevenueList>
      ) : (
        <div className="revenue-empty">
          <Search size={22} aria-hidden className="mx-auto mb-3 text-faint" />
          <p>Look up a customer to see their subscriptions.</p>
          <p className="mt-1 text-xs text-faint">
            Access, renewals, and billing status across stores.
          </p>
        </div>
      )}
    </div>
  )
}
