import { useRef, useState } from 'react'
import { ExternalLink, LockKeyhole } from '@inlark/ui/icons'
import { AppStoreIcon } from './AppStoreIcon'
import { storeError } from './model'
import { appStoreServices, type AppStoreServices } from './services'
import { useStoreConnection } from './useAppStore'
import '../revenuecat/revenuecat.css'

const empty = { issuerId: '', keyId: '', privateKey: '' }

export function AppStoreSettings({ services = appStoreServices }: { services?: AppStoreServices }) {
  const connection = useStoreConnection(services)
  const connected = connection.value === true
  const [form, setForm] = useState(false)
  const [key, setKey] = useState(empty)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const close = () => {
    setKey(empty)
    setError('')
    setForm(false)
    requestAnimationFrame(() => trigger.current?.focus())
  }
  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await connection.change(action)
      close()
    } catch (error) {
      setError(storeError(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-label="App Store Connect integration" className="revenue-connection">
      <div className="revenue-connection-heading">
        <span className="revenue-brand">
          <AppStoreIcon size={23} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h3>App Store Connect</h3>
          <p>Follow releases, customer reviews, and TestFlight builds.</p>
          {connected && (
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
            disabled={!services.available || busy}
            onClick={() => setForm(true)}
          >
            {connected ? 'Update key' : 'Connect App Store Connect'}
          </button>
        )}
      </div>
      {(error || connection.error) && (
        <div role="alert" className="revenue-error">
          {error || connection.error}
        </div>
      )}
      {!services.available && (
        <p className="px-5 pb-4 text-xs text-muted">
          Open the desktop app to connect App Store Connect.
        </p>
      )}
      {form && (
        <form
          className="revenue-key-form"
          aria-busy={busy}
          onSubmit={(event) => {
            event.preventDefault()
            void run(() => services.connect(key))
          }}
        >
          <p>
            Create a team key under Users and Access → Integrations. inlark only reads data, so give
            the key the least access that covers your apps.
          </p>
          <label htmlFor="appstore-issuer">Issuer ID</label>
          <input
            id="appstore-issuer"
            autoFocus
            autoComplete="off"
            spellCheck={false}
            maxLength={36}
            disabled={busy}
            value={key.issuerId}
            onChange={(event) => setKey({ ...key, issuerId: event.target.value.trim() })}
          />
          <label htmlFor="appstore-key-id">Key ID</label>
          <input
            id="appstore-key-id"
            autoComplete="off"
            spellCheck={false}
            maxLength={20}
            disabled={busy}
            value={key.keyId}
            onChange={(event) => setKey({ ...key, keyId: event.target.value.trim() })}
          />
          <label htmlFor="appstore-private-key">Private key (.p8 file)</label>
          <input
            id="appstore-private-key"
            type="file"
            accept=".p8"
            disabled={busy}
            onChange={(event) => {
              const file = event.target.files?.[0]
              setError('')
              setKey((value) => ({ ...value, privateKey: '' }))
              if (!file) return
              if (file.size > 2048) return setError('That file is too large to be a .p8 key.')
              void file.text().then(
                (privateKey) => setKey((value) => ({ ...value, privateKey })),
                () => setError('Could not read that file.'),
              )
            }}
          />
          <span className="flex items-center gap-1.5 text-[11px] text-faint">
            <LockKeyhole size={12} aria-hidden /> Saved in your system credential store.
          </span>
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <button
              type="button"
              className="revenue-button mr-auto"
              onClick={() =>
                void services
                  .open('https://appstoreconnect.apple.com/access/integrations/api')
                  .catch((error) => setError(storeError(error)))
              }
            >
              <ExternalLink size={13} aria-hidden /> Open API keys
            </button>
            <button type="button" className="revenue-button" disabled={busy} onClick={close}>
              Cancel
            </button>
            <button
              type="submit"
              className="revenue-button revenue-primary"
              disabled={busy || !key.issuerId || !key.keyId || !key.privateKey}
            >
              {busy ? 'Connecting…' : 'Connect'}
            </button>
          </div>
        </form>
      )}
      {connected && !form && (
        <div className="revenue-connection-footer">
          <span>Read-only in inlark</span>
          <button
            type="button"
            className="revenue-button"
            disabled={busy}
            onClick={() => void run(services.disconnect)}
          >
            {busy ? 'Disconnecting…' : 'Disconnect'}
          </button>
        </div>
      )}
    </section>
  )
}
