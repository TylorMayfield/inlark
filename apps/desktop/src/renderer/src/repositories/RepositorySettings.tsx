import type { GitHubConnection } from '@inlark/core'
import { ExternalLink, Github, LockKeyhole } from '@inlark/ui/icons'
import { useEffect, useRef, useState } from 'react'
import { useRepositoryServices } from './runtime'
import { repositoryButton, repositoryError } from './presentation'

export function RepositorySettings() {
  const services = useRepositoryServices()
  const [connection, setConnection] = useState<GitHubConnection | null>()
  const [form, setForm] = useState(false)
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [checking, setChecking] = useState(services.available)
  const connectTrigger = useRef<HTMLButtonElement>(null)
  const focusTrigger = () => requestAnimationFrame(() => connectTrigger.current?.focus())
  useEffect(() => {
    if (!services.available) return
    let active = true
    setChecking(true)
    void services.connection().then(
      (result) => {
        if (active) {
          setConnection(result)
          setChecking(false)
        }
      },
      (cause) => {
        if (active) {
          setError(repositoryError(cause, 'Could not load your GitHub connection.'))
          setChecking(false)
        }
      },
    )
    return () => {
      active = false
    }
  }, [services, revision])

  async function connect() {
    if (busy || checking) return
    setBusy(true)
    setError('')
    try {
      setConnection(await services.connect(token.trim()))
      setForm(false)
      focusTrigger()
    } catch (cause) {
      setError(repositoryError(cause, 'Could not connect GitHub. Check your token and try again.'))
    } finally {
      setToken('')
      setBusy(false)
    }
  }

  async function disconnect() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await services.disconnect()
      setConnection(null)
      setForm(false)
      setToken('')
      focusTrigger()
    } catch (cause) {
      setError(repositoryError(cause, 'Could not disconnect GitHub. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  async function openTokenSettings() {
    try {
      await services.open('https://github.com/settings/personal-access-tokens/new')
    } catch {
      setError(
        'Could not open GitHub. Visit github.com/settings/personal-access-tokens to create a token.',
      )
    }
  }

  return (
    <div className="grid gap-6">
      <section
        aria-label="GitHub integration"
        className="overflow-hidden rounded-lg border border-border-strong bg-surface/40"
      >
        <div className="flex flex-wrap items-start gap-4 p-5">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-border-strong bg-raised text-strong">
            <Github size={23} aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="text-[14px] font-semibold text-strong">GitHub</h3>
            <p className="mt-1 text-[12px] leading-relaxed text-muted">
              Bring your repositories and their conversations together in Projects.
            </p>
            {connection && (
              <p role="status" className="mt-3 text-[12px] text-secondary">
                Connected as <span className="font-medium text-strong">@{connection.login}</span>
              </p>
            )}
          </div>
          {!form && (
            <button
              ref={connectTrigger}
              type="button"
              className={repositoryButton}
              disabled={busy || !services.available || checking}
              onClick={() => {
                setError('')
                setForm(true)
              }}
            >
              {connection ? 'Update token' : checking ? 'Checking connection…' : 'Connect GitHub'}
            </button>
          )}
        </div>
        {error && (
          <div role="alert" className="mx-5 mb-4 text-[12px] leading-relaxed text-danger">
            {error}
            {connection === undefined && !form && (
              <button
                type="button"
                className={repositoryButton + ' ml-2'}
                disabled={busy || checking}
                onClick={() => {
                  setError('')
                  setRevision((n) => n + 1)
                }}
              >
                Retry
              </button>
            )}
          </div>
        )}
        {!services.available && (
          <p className="mx-5 mb-4 text-[12px] text-muted">
            Open the desktop app to connect GitHub.
          </p>
        )}
        {form && (
          <form
            className="grid gap-4 border-t border-border p-5"
            onSubmit={(event) => {
              event.preventDefault()
              void connect()
            }}
            aria-busy={busy}
          >
            <div>
              <p className="text-[12px] leading-relaxed text-secondary">
                Create a fine-grained access token for the repositories you choose, with{' '}
                <span className="font-medium text-strong">Metadata: read-only</span> permission.
              </p>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">
                To clone or pull private code, add Contents: read. To push branches and create pull
                requests, use Contents: read and write and Pull requests: read and write.
              </p>
              <button
                type="button"
                className="mt-2 inline-flex items-center gap-1.5 rounded text-[12px] text-primary hover:underline focus-visible:outline-2"
                onClick={() => void openTokenSettings()}
              >
                Create a token on GitHub <ExternalLink size={12} aria-hidden />
              </button>
            </div>
            <label className="grid gap-2 text-[12px] font-medium text-secondary">
              GitHub access token
              <input
                autoFocus
                type="password"
                name="github-token"
                autoComplete="off"
                spellCheck={false}
                maxLength={255}
                required
                value={token}
                disabled={busy}
                onChange={(event) => setToken(event.target.value)}
                placeholder="github_pat_…"
                className="w-full rounded-md border border-border-strong bg-raised px-3 py-2.5 font-mono text-[12px] focus-visible:outline-2"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className={repositoryButton}
                disabled={busy}
                onClick={() => {
                  setForm(false)
                  setToken('')
                  focusTrigger()
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className={
                  repositoryButton + ' bg-primary-solid text-white hover:bg-primary-solid/90'
                }
                disabled={busy || !token.trim()}
              >
                {busy ? 'Connecting…' : 'Connect GitHub'}
              </button>
            </div>
          </form>
        )}
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border px-5 py-4">
          <p className="inline-flex items-center gap-2 text-[11px] text-muted">
            <LockKeyhole size={13} aria-hidden /> Tokens stay in your system credential store.
          </p>
          {connection && (
            <button
              type="button"
              className="rounded text-[12px] text-muted hover:text-danger focus-visible:outline-2 disabled:opacity-40"
              disabled={busy}
              onClick={() => void disconnect()}
            >
              {busy && !form ? 'Disconnecting…' : 'Disconnect'}
            </button>
          )}
        </div>
      </section>
    </div>
  )
}
