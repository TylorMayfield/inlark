import { friendlyError } from '@inlark/core'
import { Button, Select, Notice, Switch } from '@inlark/ui'
import { ArrowUpRight, Check, Lock } from '@inlark/ui/icons'
import { useId, useRef, useState, type FormEvent } from 'react'
import type { NativeMailProvider, NativeSession } from '../contracts'
import { normalizeGmailPassword } from '../model'
import { useNativeMailServices } from '../runtime'
import { ProviderMark } from './ProviderMark'

const providers: readonly { id: NativeMailProvider; label: string; detail: string }[] = [
  { id: 'gmail', label: 'Gmail', detail: 'Google and Google Workspace' },
  { id: 'jmap', label: 'Other', detail: 'Any service that supports JMAP' },
]

export function AddAccountForm({
  connected,
  cancel,
  onPendingChange,
}: {
  connected: (session: NativeSession, provider: NativeMailProvider) => Promise<void>
  cancel: () => void
  onPendingChange: (pending: boolean) => void
}) {
  const services = useNativeMailServices()
  const [provider, setProvider] = useState<NativeMailProvider>('gmail')
  const [authMode, setAuthMode] = useState<'basic' | 'bearer'>('basic')
  const [remember, setRemember] = useState(true)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const busy = useRef(false)
  const secret = useRef<HTMLInputElement>(null)
  const prefix = useId()
  const gmail = provider === 'gmail'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy.current) return
    const data = new FormData(event.currentTarget)
    const password = gmail
      ? normalizeGmailPassword(String(data.get('password') || ''))
      : String(data.get('password') || '')
    if (secret.current) secret.current.value = ''
    if (!password) {
      setError(
        gmail ? 'Enter a 16-character Google app password.' : 'Enter your app password or token.',
      )
      secret.current?.focus()
      return
    }
    let serverUrl = ''
    if (!gmail) {
      try {
        const url = new URL(String(data.get('serverUrl') || '').trim())
        if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error()
        serverUrl = url.href
      } catch {
        setError(
          'Enter a server address that starts with https://, without a username, password or # in it.',
        )
        return
      }
    }
    busy.current = true
    setPending(true)
    onPendingChange(true)
    setError('')
    try {
      const session = await services[provider].connect({
        username: String(data.get('username') || '').trim(),
        password,
        serverUrl,
        authMode: gmail ? 'basic' : authMode,
        ...(gmail ? { remember } : {}),
      })
      if (!session.accounts.length) throw new Error('No accessible mailboxes were found.')
      await connected(session, provider)
    } catch (cause) {
      setError(friendlyError(cause, 'Couldn’t connect. Check your sign-in details and try again.'))
      requestAnimationFrame(() => secret.current?.focus())
    } finally {
      busy.current = false
      setPending(false)
      onPendingChange(false)
    }
  }

  const token = !gmail && authMode === 'bearer'
  return (
    <form
      className="native-add-account"
      onSubmit={(event) => void submit(event)}
      aria-label="Add email account"
      aria-busy={pending}
    >
      <fieldset disabled={pending}>
        <legend className="sr-only">Email provider</legend>
        <div className="native-add-account-providers">
          {providers.map(({ id, label, detail }) => (
            <label key={id} className="native-add-account-provider">
              <input
                type="radio"
                className="sr-only"
                name="provider"
                value={id}
                checked={provider === id}
                onChange={() => {
                  setProvider(id)
                  setError('')
                }}
              />
              <ProviderMark provider={id} />
              <span>
                <strong>{label}</strong>
                <small>{detail}</small>
              </span>
              <Check size={15} className="native-add-account-check" aria-hidden />
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset disabled={pending}>
        <legend className="sr-only">Account details</legend>
        <div className="native-settings-list">
          {!gmail && (
            <>
              <div className="native-add-account-field">
                <label htmlFor={`${prefix}-server`}>Server address</label>
                <div>
                  <input
                    id={`${prefix}-server`}
                    name="serverUrl"
                    type="url"
                    placeholder="https://mail.example.com/.well-known/jmap"
                    aria-describedby={`${prefix}-server-help`}
                    autoCapitalize="none"
                    spellCheck={false}
                    required
                  />
                  <p id={`${prefix}-server-help`}>
                    Your email service calls this the JMAP session URL.
                  </p>
                </div>
              </div>
              <div className="native-add-account-field">
                <label htmlFor={`${prefix}-auth`}>Sign in with</label>
                <Select
                  id={`${prefix}-auth`}
                  value={authMode}
                  disabled={pending}
                  onValueChange={setAuthMode}
                  options={[
                    { value: 'basic', label: 'Email and app password' },
                    { value: 'bearer', label: 'API token' },
                  ]}
                />
              </div>
            </>
          )}
          <div className="native-add-account-field">
            <label htmlFor={`${prefix}-email`}>{token ? 'Account label' : 'Email address'}</label>
            <input
              id={`${prefix}-email`}
              name="username"
              type={gmail ? 'email' : 'text'}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={gmail ? 'you@gmail.com' : 'you@example.com'}
              required={!token}
              autoFocus
            />
          </div>
          <div className="native-add-account-field">
            <label htmlFor={`${prefix}-secret`}>{token ? 'API token' : 'App password'}</label>
            <div>
              <input
                ref={secret}
                id={`${prefix}-secret`}
                name="password"
                type="password"
                autoComplete="new-password"
                placeholder={gmail ? '16 characters' : undefined}
                aria-describedby={gmail ? `${prefix}-help` : undefined}
                required
              />
              {gmail && (
                <p id={`${prefix}-help`}>
                  Not your usual password.{' '}
                  <a
                    href="https://myaccount.google.com/apppasswords"
                    target="_blank"
                    rel="noreferrer"
                    onClick={(event) => {
                      if (!services.gmail.openAppPasswordSettings) return
                      event.preventDefault()
                      void services.gmail
                        .openAppPasswordSettings()
                        .catch(() =>
                          setError(
                            'Couldn’t open your browser. Visit myaccount.google.com/apppasswords to create an app password.',
                          ),
                        )
                    }}
                  >
                    Create one with Google
                    <ArrowUpRight size={12} aria-hidden />
                  </a>
                  <br />
                  2-Step Verification must be on first.
                </p>
              )}
            </div>
          </div>
          {gmail && (
            <div className="native-settings-row">
              <div>
                <h4>Stay signed in</h4>
                <p>Reconnects on its own when you open inlark.</p>
              </div>
              <Switch
                aria-label="Stay signed in"
                checked={remember}
                disabled={pending}
                onCheckedChange={setRemember}
              />
            </div>
          )}
        </div>
      </fieldset>
      {error && <Notice>{error}</Notice>}
      <div className="native-add-account-footer">
        <p>
          <Lock size={13} aria-hidden />
          {gmail && remember
            ? 'Saved in your system’s password store.'
            : 'Signed in until you close inlark.'}
        </p>
        <Button type="button" variant="ghost" disabled={pending} onClick={cancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? 'Connecting…' : 'Connect account'}
        </Button>
      </div>
    </form>
  )
}
