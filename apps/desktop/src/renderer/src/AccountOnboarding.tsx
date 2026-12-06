import { useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { invoke } from '@tauri-apps/api/core'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Inbox,
  Key,
  Lock,
  Mail,
  Search,
  ShieldCheck,
  Star,
} from '@inlark/ui/icons'
import { Wordmark } from '@inlark/ui/components/wordmark'
import { Select } from '@inlark/ui'
import appIcon from '../../../resources/icon-mark.svg?no-inline'
import {
  normalizeGmailPassword,
  type NativeConnect,
  type NativeJmap,
  type NativeSession,
} from './jmap-native'
import './onboarding.css'

export type MailProvider = 'gmail' | 'jmap'
type Step = 'welcome' | 'connect' | 'ready'

function GmailMark() {
  return (
    <svg width="23" height="19" viewBox="0 0 24 20" fill="none" aria-hidden="true">
      <path d="M2 18V4l10 8L22 4v14" stroke="#4285F4" strokeWidth="4" strokeLinejoin="round" />
      <path d="M2 4l10 8L22 4" stroke="#EA4335" strokeWidth="4" strokeLinejoin="round" />
      <path d="M2 10V4" stroke="#C5221F" strokeWidth="4" />
      <path d="M22 10V4" stroke="#FBBC04" strokeWidth="4" />
      <path d="M22 10v8" stroke="#34A853" strokeWidth="4" />
    </svg>
  )
}

function InboxPreview() {
  return (
    <div className="onboarding-preview" aria-hidden="true">
      <div className="onboarding-preview-top">
        <span className="onboarding-preview-dots">
          <i />
          <i />
          <i />
        </span>
        <span>A little more headspace.</span>
        <Search size={14} />
      </div>
      <div className="onboarding-preview-body">
        <div className="onboarding-preview-rail">
          <img src={appIcon} alt="" />
          <Inbox size={17} />
          <Star size={17} />
          <Mail size={17} />
        </div>
        <div className="onboarding-preview-mail">
          <div className="onboarding-preview-heading">
            <span>
              Inbox <small>3</small>
            </span>
            <span className="onboarding-key">⌘ K</span>
          </div>
          <div className="onboarding-preview-tabs">
            <span>All messages</span>
            <span>Unread</span>
            <span>Focused</span>
          </div>
          <p className="onboarding-preview-day">TODAY</p>
          {[
            [
              'JL',
              'Jamie Lee',
              'A fresh perspective',
              'That’s exactly what I had in mind.',
              '9:41',
              'violet',
            ],
            [
              'S',
              'Studio',
              'Something worth making',
              'A few ideas for our next chapter.',
              '9:30',
              'blue',
            ],
            [
              'A',
              'Alex',
              'Coffee, then conquer?',
              'The usual place. See you there.',
              '8:52',
              'peach',
            ],
          ].map(([initials, name, subject, preview, time, color]) => (
            <div className="onboarding-preview-row" key={name}>
              <span className={`onboarding-avatar ${color}`}>{initials}</span>
              <div>
                <strong>{name}</strong>
                <b>{subject}</b>
                <span>{preview}</span>
              </div>
              <time>{time}</time>
              <i />
            </div>
          ))}
          <div className="onboarding-preview-bottom">
            <Check size={13} /> Room for what matters.
          </div>
        </div>
      </div>
    </div>
  )
}

export function AccountOnboarding({
  client,
  complete,
  back,
  provider,
  setProvider,
  canConnect,
  contacts,
  calendar,
  restoreError,
  retryRestore,
}: {
  client: NativeJmap
  complete: (session: NativeSession) => void
  back: () => void
  provider: MailProvider
  setProvider?: (provider: MailProvider) => void
  canConnect: boolean
  contacts?: () => void
  calendar?: () => void
  restoreError?: string
  retryRestore?: () => void
}) {
  const [step, setStep] = useState<Step>('welcome')
  const [authMode, setAuthMode] = useState<NativeConnect['authMode']>('basic')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [session, setSession] = useState<NativeSession | null>(null)
  const [address, setAddress] = useState('')
  const [remember, setRemember] = useState(true)
  const busy = useRef(false)
  const passwordInput = useRef<HTMLInputElement>(null)
  const restorePasswordFocus = useRef(false)
  useLayoutEffect(() => {
    if (!pending && restorePasswordFocus.current) {
      restorePasswordFocus.current = false
      passwordInput.current?.focus()
    }
  }, [pending])
  const heading = useRef<HTMLHeadingElement>(null)
  const firstRender = useRef(true)
  useLayoutEffect(() => {
    if (firstRender.current) {
      firstRender.current = false
      return
    }
    heading.current?.focus()
  }, [step])

  function choose(next: MailProvider) {
    setProvider?.(next)
    setError('')
    setAuthMode('basic')
    setStep('connect')
  }

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy.current || !canConnect) return
    const form = event.currentTarget
    const data = new FormData(form)
    const passwordField = form.elements.namedItem('secret') as HTMLInputElement
    const password = passwordField.value
    passwordField.value = ''
    const secret = provider === 'gmail' ? normalizeGmailPassword(password) : password
    if (!secret) {
      setError(
        provider === 'gmail'
          ? 'Enter a 16-character Google app password, not your Google Account password.'
          : 'Enter your app password or API token.',
      )
      passwordField.focus()
      return
    }
    let serverUrl = ''
    if (provider === 'jmap') {
      try {
        const parsed = new URL(String(data.get('serverUrl') || '').trim())
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash)
          throw new Error()
        serverUrl = parsed.href
      } catch {
        setError('Enter an HTTPS JMAP session URL without embedded credentials or a fragment.')
        return
      }
    }
    busy.current = true
    setPending(true)
    setError('')
    try {
      const connected = await client.connect({
        serverUrl,
        username: String(data.get('username') || '').trim(),
        password: secret,
        authMode: provider === 'gmail' ? 'basic' : authMode,
        ...(provider === 'gmail' ? { remember } : {}),
      })
      if (!connected.accounts.length) {
        await client.disconnect()
        setError(
          'Your provider did not return an accessible mailbox. Check your account permissions and try again.',
        )
        return
      }
      setSession(connected)
      setStep('ready')
    } catch (cause) {
      setError(
        typeof cause === 'string' && provider === 'gmail'
          ? cause
          : provider === 'gmail'
            ? 'Gmail couldn’t connect. Check your email and app password, and make sure your account allows app passwords.'
            : 'We couldn’t connect to your mailbox. Check the session URL and your app password or API token.',
      )
      restorePasswordFocus.current = true
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  const stepIndex = step === 'welcome' ? 0 : step === 'connect' ? 1 : 2
  const gmail = provider === 'gmail'
  return (
    <main className="onboarding">
      <section className="onboarding-story" aria-label="Welcome to inlark">
        <div className="onboarding-brand">
          <img src={appIcon} alt="" />
          <Wordmark height={24} />
        </div>
        <div className="onboarding-story-content">
          <span className="onboarding-eyebrow">A CONSIDERED HOME FOR YOUR EMAIL</span>
          <h2>
            A clearer inbox.
            <br />
            <span>A lighter day.</span>
          </h2>
          <p>
            Less noise. More focus. A little space to enjoy
            <br className="onboarding-wide-break" /> what’s on the other side of your inbox.
          </p>
          <InboxPreview />
          <div className="onboarding-story-caption">
            <span>
              <Search size={14} /> Find your flow
            </span>
            <i />
            <span>
              <Key size={14} /> Keep your hands on the keys
            </span>
          </div>
        </div>
        <div className="onboarding-story-footer">
          <Lock size={13} />
          <span>Your email stays between you and your provider.</span>
        </div>
      </section>
      <section className="onboarding-setup" aria-label="Set up your mailbox">
        <nav className="onboarding-progress" aria-label="Setup progress">
          <ol>
            {['Your account', 'Connect', 'Ready'].map((name, index) => (
              <li
                key={name}
                aria-current={index === stepIndex ? 'step' : undefined}
                data-complete={index < stepIndex}
              >
                <span>{index < stepIndex ? <Check size={12} /> : index + 1}</span>
                {name}
              </li>
            ))}
          </ol>
        </nav>
        <div className="onboarding-form-area">
          {step === 'welcome' ? (
            <div className="onboarding-step">
              <span className="onboarding-eyebrow">MAKE YOURSELF AT HOME</span>
              <h1 ref={heading} tabIndex={-1}>
                Welcome to inlark.
              </h1>
              <p className="onboarding-description">
                Your next good day starts here.
                <br />
                Connect your email to get settled in.
              </p>
              {restoreError && (
                <div className="onboarding-notice" role="alert">
                  <p>{restoreError}</p>
                  <button className="onboarding-text-button" onClick={retryRestore}>
                    Try again <ChevronRight size={14} />
                  </button>
                </div>
              )}
              <div className="onboarding-providers">
                {!setProvider && !gmail ? null : (
                  <button className="onboarding-provider" onClick={() => choose('gmail')}>
                    <span className="onboarding-provider-icon">
                      <GmailMark />
                    </span>
                    <span>
                      <strong>Connect Gmail</strong>
                      <small>Google &amp; Google Workspace</small>
                    </span>
                    <ChevronRight size={17} />
                  </button>
                )}
                {!setProvider && gmail ? null : (
                  <button className="onboarding-provider" onClick={() => choose('jmap')}>
                    <span className="onboarding-provider-icon">
                      <Mail size={23} />
                    </span>
                    <span>
                      <strong>Connect another account</strong>
                      <small>A JMAP-compatible mail provider</small>
                    </span>
                    <ChevronRight size={17} />
                  </button>
                )}
              </div>
              <p className="onboarding-support-note">
                Gmail currently connects with an app password.
              </p>
              <div className="onboarding-trust">
                <ShieldCheck size={17} />
                <p>
                  A direct connection to your mail provider.
                  <br />
                  <span>No inlark account. No tracking.</span>
                </p>
              </div>
              <div className="onboarding-divider" />
              <button className="onboarding-text-button onboarding-explore" onClick={back}>
                Take a look around first <ChevronRight size={14} />
              </button>
              <p className="onboarding-explore-note">Explore a sample inbox. No account needed.</p>
            </div>
          ) : step === 'connect' ? (
            <div className="onboarding-step">
              <button
                className="onboarding-text-button onboarding-back"
                disabled={pending}
                onClick={() => {
                  setStep('welcome')
                  setError('')
                }}
              >
                <ChevronLeft size={14} /> Your account
              </button>
              <div className="onboarding-service-mark">
                {gmail ? <GmailMark /> : <Mail size={24} />}
              </div>
              <h1 ref={heading} tabIndex={-1}>
                {gmail ? 'Bring your Gmail home.' : 'Your mailbox, meet inlark.'}
              </h1>
              <p className="onboarding-description">
                {gmail
                  ? 'One secure connection. A fresh place for your email.'
                  : 'Use the connection details from your JMAP provider.'}
              </p>
              {!canConnect && (
                <p className="onboarding-notice" role="note">
                  You’re previewing setup. Connect accounts in the desktop app; please don’t enter
                  credentials here.
                </p>
              )}
              <form onSubmit={connect} autoComplete="off" aria-busy={pending}>
                <fieldset disabled={pending || !canConnect}>
                  {gmail || authMode === 'basic' ? (
                    <label className="onboarding-label">
                      {gmail ? 'Email address' : 'Username'}
                      <input
                        name="username"
                        type={gmail ? 'email' : 'text'}
                        value={address}
                        onChange={(event) => setAddress(event.target.value)}
                        placeholder={gmail ? 'you@gmail.com' : 'you@example.com'}
                        maxLength={320}
                        required
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
                      />
                    </label>
                  ) : null}
                  {!gmail && (
                    <>
                      <label className="onboarding-label">
                        JMAP session URL
                        <input
                          type="url"
                          name="serverUrl"
                          placeholder="https://mail.example.com/jmap/session"
                          maxLength={2048}
                          required
                          autoCapitalize="none"
                          spellCheck={false}
                        />
                      </label>
                      <label className="onboarding-label">
                        Sign-in method
                        <Select
                          aria-label="Sign-in method"
                          value={authMode}
                          disabled={pending}
                          onValueChange={(value) => {
                            setAuthMode(value)
                            setError('')
                          }}
                          options={[
                            { value: 'basic', label: 'Username and app password' },
                            { value: 'bearer', label: 'API token' },
                          ]}
                        />
                      </label>
                    </>
                  )}
                  <label className="onboarding-label">
                    {gmail ? 'App password' : authMode === 'basic' ? 'App password' : 'API token'}
                    <input
                      key={provider + authMode}
                      ref={passwordInput}
                      name="secret"
                      type="password"
                      placeholder={
                        gmail
                          ? 'Your 16-character app password'
                          : 'Enter your app password or token'
                      }
                      maxLength={4096}
                      autoComplete="off"
                      required
                      aria-describedby={
                        gmail ? 'gmail-password-help connection-privacy' : 'connection-privacy'
                      }
                      aria-invalid={error ? true : undefined}
                    />
                  </label>
                </fieldset>
                {gmail && (
                  <details className="onboarding-help" id="gmail-password-help">
                    <summary>How do I get an app password?</summary>
                    <ol>
                      <li>Turn on Two-Step Verification in your Google Account.</li>
                      <li>Create an app password named “inlark”.</li>
                      <li>Paste the 16-character password above.</li>
                    </ol>
                    <p>
                      Use an app password, rather than your regular Google password. Some work and
                      school accounts don’t allow them.
                    </p>
                    <a
                      href="https://myaccount.google.com/apppasswords"
                      target="_blank"
                      rel="noreferrer"
                      onClick={(event) => {
                        if (!canConnect) return
                        event.preventDefault()
                        void invoke('open_mail_link', {
                          url: 'https://myaccount.google.com/apppasswords',
                        }).catch(() =>
                          setError(
                            'Couldn’t open your browser. Visit myaccount.google.com/apppasswords to create an app password.',
                          ),
                        )
                      }}
                    >
                      Open Google app passwords <ChevronRight size={12} />
                    </a>
                  </details>
                )}
                {error && (
                  <p className="onboarding-error" role="alert">
                    {error}
                  </p>
                )}
                {gmail && (
                  <label className="onboarding-remember">
                    <input
                      type="checkbox"
                      checked={remember}
                      disabled={pending || !canConnect}
                      onChange={(event) => setRemember(event.target.checked)}
                    />
                    Stay signed in on this device
                  </label>
                )}
                <button
                  className="onboarding-primary"
                  type="submit"
                  disabled={pending || !canConnect}
                >
                  {pending ? (
                    <>
                      <span className="onboarding-spinner" /> Connecting your mailbox…
                    </>
                  ) : (
                    <>
                      Connect {gmail ? 'Gmail' : 'account'}
                      <ChevronRight size={16} />
                    </>
                  )}
                </button>
                <p className="onboarding-privacy" id="connection-privacy">
                  <Lock size={12} />
                  {gmail && remember
                    ? 'Your app password is protected by your system’s credential store.'
                    : 'Credentials are kept in memory for this session.'}
                  <br />
                  {gmail && remember
                    ? 'inlark reconnects automatically when you reopen it.'
                    : 'You’ll reconnect when you reopen inlark.'}
                </p>
              </form>
            </div>
          ) : (
            <div className="onboarding-step onboarding-ready">
              <div className="onboarding-success-mark">
                <Check size={28} />
              </div>
              <span className="onboarding-eyebrow">ALL SETTLED IN</span>
              <h1 ref={heading} tabIndex={-1}>
                You’re right at home.
              </h1>
              <p className="onboarding-description">
                Your mailbox is connected.
                <br />
                Let’s make a little room for what matters.
              </p>
              <div className="onboarding-account-summary">
                <span className="onboarding-provider-icon">
                  {gmail ? <GmailMark /> : <Mail size={22} />}
                </span>
                <span>
                  <strong>{address || session?.accounts[0]?.name || 'Your mailbox'}</strong>
                  <small>
                    {gmail ? 'Gmail' : 'JMAP'} ·{' '}
                    {gmail && remember
                      ? 'Sign-in saved on this device'
                      : 'Connected for this session'}
                  </small>
                </span>
                <Check size={16} />
              </div>
              {gmail && (
                <p className="onboarding-description">
                  Gmail connects your mail. Add Google Calendar separately from Calendar.
                </p>
              )}
              <button
                className="onboarding-primary"
                onClick={() => {
                  if (session) complete(session)
                }}
              >
                Open my inbox <ChevronRight size={16} />
              </button>
              <div className="onboarding-shortcut-tip">
                <span className="onboarding-key">J</span>
                <span className="onboarding-key">K</span> Move through mail at your own pace.
              </div>
            </div>
          )}
        </div>
        <footer className="onboarding-setup-footer">
          <span>Thoughtfully made. Yours to enjoy.</span>
          {step === 'welcome' && (contacts || calendar) && (
            <div>
              {calendar && <button onClick={calendar}>Calendar</button>}
              {contacts && <button onClick={contacts}>Contacts</button>}
            </div>
          )}
        </footer>
      </section>
    </main>
  )
}
