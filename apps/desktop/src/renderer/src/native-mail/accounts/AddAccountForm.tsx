import { SidebarItem } from '../navigation/WorkspaceSidebar'
import { Button, Select } from '@inlark/ui'
import { ArrowLeft, Lock, Mail } from '@inlark/ui/icons'
import { useId, useRef, useState, type FormEvent } from 'react'
import type { NativeMailProvider, NativeSession } from '../contracts'
import { normalizeGmailPassword } from '../model'
import { useNativeMailServices } from '../runtime'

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
        setError('Enter an HTTPS JMAP session URL without embedded credentials or a fragment.')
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
        ...(gmail ? { remember: data.get('remember') === 'on' } : {}),
      })
      if (!session.accounts.length) throw new Error('No accessible mailboxes were found.')
      await connected(session, provider)
    } catch (cause) {
      setError(
        typeof cause === 'string'
          ? cause
          : cause instanceof Error
            ? cause.message
            : 'Couldn’t connect. Check your sign-in details and try again.',
      )
      requestAnimationFrame(() => secret.current?.focus())
    } finally {
      busy.current = false
      setPending(false)
      onPendingChange(false)
    }
  }

  return (
    <div className="native-add-account">
      <SidebarItem className="w-fit" disabled={pending} onClick={cancel}>
        <ArrowLeft size={14} aria-hidden /> Your accounts
      </SidebarItem>
      <div className="native-add-account-intro">
        <span className="native-settings-account-icon" aria-hidden>
          <Mail size={20} />
        </span>
        <h3>Add an email account</h3>
        <p>Keep work, personal, and everything in between close at hand.</p>
      </div>
      <form
        onSubmit={(event) => void submit(event)}
        aria-label="Add email account"
        aria-busy={pending}
      >
        <fieldset disabled={pending}>
          <legend className="sr-only">Account details</legend>
          <label htmlFor={`${prefix}-provider`}>Email provider</label>
          <Select
            id={`${prefix}-provider`}
            value={provider}
            disabled={pending}
            onValueChange={(value) => {
              setProvider(value)
              setError('')
            }}
            options={[
              { value: 'gmail', label: 'Gmail / Google Workspace' },
              { value: 'jmap', label: 'Other account · JMAP' },
            ]}
          />
          {!gmail && (
            <>
              <label htmlFor={`${prefix}-server`}>JMAP session URL</label>
              <input
                id={`${prefix}-server`}
                name="serverUrl"
                type="url"
                placeholder="https://mail.example.com/.well-known/jmap"
                required
              />
              <label htmlFor={`${prefix}-auth`}>Sign-in method</label>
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
            </>
          )}
          <label htmlFor={`${prefix}-email`}>
            {gmail || authMode === 'basic' ? 'Email address' : 'Account label'}
          </label>
          <input
            id={`${prefix}-email`}
            name="username"
            type={gmail ? 'email' : 'text'}
            autoComplete="username"
            placeholder="you@example.com"
            required={gmail || authMode === 'basic'}
            autoFocus
          />
          <label htmlFor={`${prefix}-secret`}>
            {!gmail && authMode === 'bearer' ? 'API token' : 'App password'}
          </label>
          <input
            ref={secret}
            id={`${prefix}-secret`}
            name="password"
            type="password"
            autoComplete="new-password"
            aria-describedby={`${prefix}-help`}
            required
          />
          <p id={`${prefix}-help`} className="native-add-account-help">
            {gmail ? (
              <>
                Use a Google app password from your{' '}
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
                  Google Account
                </a>
                . Two-Step Verification must be enabled.
              </>
            ) : (
              'Use the session URL and credentials provided by your email service.'
            )}
          </p>
          {gmail ? (
            <label className="native-add-account-remember">
              <input name="remember" type="checkbox" defaultChecked />
              Stay signed in on this device
            </label>
          ) : (
            <p className="native-add-account-help">
              JMAP accounts stay connected until you close inlark.
            </p>
          )}
        </fieldset>
        {error && (
          <p role="alert" className="native-add-account-error">
            {error}
          </p>
        )}
        <div className="native-add-account-actions">
          <Button type="button" disabled={pending} onClick={cancel}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={pending}>
            {pending ? 'Connecting…' : 'Connect account'}
          </Button>
        </div>
        <p className="native-add-account-privacy">
          <Lock size={12} aria-hidden /> Your sign-in is stored securely on your device.
        </p>
      </form>
    </div>
  )
}
