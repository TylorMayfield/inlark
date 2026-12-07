import { useRef, useState } from 'react'
import { ExternalLink, LockKeyhole } from '@inlark/ui/icons'
import { useRevenueCat } from './runtime'
import { revenueError } from './model'
import { RevenueIcon } from './RevenueIcon'
import { RevenueConnectionDetails } from './RevenueConnectionDetails'
import './revenuecat.css'

export function RevenueCatSettings() {
  const revenue = useRevenueCat()
  const [form, setForm] = useState(false)
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const close = () => {
    setToken('')
    setForm(false)
    requestAnimationFrame(() => trigger.current?.focus())
  }
  async function connect() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await revenue.connect(token.trim())
      close()
    } catch (error) {
      setError(revenueError(error))
    } finally {
      setBusy(false)
      setToken('')
    }
  }
  return (
    <section aria-label="RevenueCat integration" className="revenue-connection">
      <div className="revenue-connection-heading">
        <span className="revenue-brand">
          <RevenueIcon size={23} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h3>RevenueCat</h3>
          <p>Keep your apps, revenue, and subscriptions in view.</p>
          {revenue.connected && (
            <span className="revenue-connected">
              <i /> Connected
            </span>
          )}
        </div>
        {!form && (
          <button
            ref={trigger}
            type="button"
            className="revenue-button"
            disabled={busy || revenue.checking || !revenue.services.available}
            onClick={() => {
              setError('')
              setForm(true)
            }}
          >
            {revenue.checking
              ? 'Checking…'
              : revenue.connected
                ? 'Update key'
                : 'Connect RevenueCat'}
          </button>
        )}
      </div>
      {revenue.connected && (
        <div className="mx-5 mb-4">
          <RevenueConnectionDetails />
        </div>
      )}
      {(error || revenue.error) && (
        <div role="alert" className="revenue-error">
          {error || revenue.error}
          {revenue.error && (
            <button
              type="button"
              className="revenue-button ml-3"
              disabled={revenue.checking}
              onClick={revenue.retryConnection}
            >
              Retry
            </button>
          )}
        </div>
      )}
      {!revenue.services.available && (
        <p className="px-5 pb-4 text-xs text-muted">Open the desktop app to connect RevenueCat.</p>
      )}
      {form && (
        <form
          className="revenue-key-form"
          aria-busy={busy}
          onSubmit={(event) => {
            event.preventDefault()
            void connect()
          }}
        >
          <p>
            Use a v2 secret key for one project, or a developer key for multiple projects. Enable
            read access for projects, apps, products, customers, subscriptions, and overview
            metrics.
          </p>
          <label htmlFor="revenuecat-key">API key</label>
          <input
            id="revenuecat-key"
            type="password"
            autoFocus
            autoComplete="off"
            spellCheck={false}
            value={token}
            maxLength={255}
            disabled={busy}
            placeholder="sk_… or dk_…"
            onChange={(event) => setToken(event.target.value)}
          />
          <span className="flex items-center gap-1.5 text-[11px] text-faint">
            <LockKeyhole size={12} aria-hidden /> Saved in your system credential store.
          </span>
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <button
              className="revenue-button mr-auto"
              type="button"
              onClick={() =>
                void revenue.services
                  .open('https://www.revenuecat.com/docs/projects/authentication')
                  .catch((error) => setError(revenueError(error)))
              }
            >
              <ExternalLink size={13} aria-hidden /> API key guide
            </button>
            <button className="revenue-button" type="button" disabled={busy} onClick={close}>
              Cancel
            </button>
            <button
              className="revenue-button revenue-primary"
              type="submit"
              disabled={busy || !token.trim()}
            >
              {busy ? 'Connecting…' : 'Connect'}
            </button>
          </div>
        </form>
      )}
      {revenue.connected && !form && (
        <div className="revenue-connection-footer">
          <span>Read-only access</span>
          <button
            className="revenue-button"
            type="button"
            disabled={busy || revenue.checking}
            onClick={async () => {
              if (busy) return
              setBusy(true)
              setError('')
              try {
                await revenue.disconnect()
                close()
              } catch (error) {
                setError(revenueError(error))
              } finally {
                setBusy(false)
              }
            }}
          >
            {busy ? 'Disconnecting…' : 'Disconnect'}
          </button>
        </div>
      )}
    </section>
  )
}
