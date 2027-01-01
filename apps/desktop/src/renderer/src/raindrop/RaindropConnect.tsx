import { Button } from '@inlark/ui'
import { Bookmark, ExternalLink, LockKeyhole } from '@inlark/ui/icons'
import { useState, type ReactNode } from 'react'
import { input, label } from '../native-mail/controls'
import { raindropError } from './model'
import { useRaindrop } from './runtime'

const apps = 'https://app.raindrop.io/settings/integrations'

/** The token goes once to the native credential store and is never read back. */
export function RaindropTokenForm({
  cancel,
  className,
  children,
}: {
  /** Also called once connected. */
  cancel?: () => void
  className?: string
  children?: ReactNode
}) {
  const { services, connected } = useRaindrop()
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  async function connect() {
    setBusy(true)
    setProblem('')
    try {
      const account = await services.connect(token)
      setBusy(false)
      cancel?.()
      connected(account)
    } catch (cause) {
      const error = raindropError(cause)
      setProblem(
        error.kind === 'signIn'
          ? 'Raindrop didn’t accept this token. Copy the test token again.'
          : error.message,
      )
      setBusy(false)
    }
  }
  return (
    <form
      aria-label="Connect Raindrop"
      className={`raindrop-form ${className ?? ''}`}
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy) void connect()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !cancel) return
        event.stopPropagation()
        if (!busy) cancel()
      }}
    >
      {children}
      <ol>
        <li>
          Open{' '}
          <button
            type="button"
            onClick={() =>
              void services
                .open(apps)
                .catch(() => setProblem('Could not open this in your browser.'))
            }
          >
            Raindrop’s integrations <ExternalLink size={11} aria-hidden />
          </button>
        </li>
        <li>Create a new app. Any name works</li>
        <li>
          Open the app, copy its <strong>Test token</strong>, and paste it here
        </li>
      </ol>
      <label className={label}>
        Test token
        <input
          className={input}
          type="password"
          value={token}
          onChange={(event) => setToken(event.currentTarget.value)}
          autoComplete="off"
          spellCheck={false}
          autoFocus
          required
          disabled={busy}
        />
      </label>
      {problem && (
        <p role="alert" className="text-xs text-danger">
          {problem}
        </p>
      )}
      <div className="flex items-center gap-2">
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? 'Connecting…' : 'Connect'}
        </Button>
        {cancel && (
          <Button variant="ghost" onClick={cancel} disabled={busy}>
            Cancel
          </Button>
        )}
      </div>
      <p className="raindrop-safe">
        <LockKeyhole size={12} aria-hidden /> Saved in your system’s credential store and only sent
        to Raindrop.
      </p>
    </form>
  )
}

/** Fills the Raindrop tab until a token is added. */
export function RaindropConnect({ reason }: { reason?: string }) {
  return (
    <div className="raindrop-connect">
      <RaindropTokenForm>
        <Bookmark size={26} strokeWidth={1.4} className="text-muted" aria-hidden />
        <div>
          <h2>{reason ? 'Add a new token' : 'Connect Raindrop'}</h2>
          <p>{reason ?? 'Find, save and organize your bookmarks without leaving inlark.'}</p>
        </div>
      </RaindropTokenForm>
    </div>
  )
}
