import { invoke } from '@tauri-apps/api/core'
import { convert } from 'html-to-text'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  chooseFolder,
  nativeGmail,
  nativeJmap,
  normalizeGmailPassword,
  parseRecipients,
  sendStatus,
  type NativeAddress,
  type NativeBody,
  type NativeConnect,
  type NativeFolder,
  type NativeIdentity,
  type NativeJmap,
  type NativeList,
  type NativeSession,
} from './jmap-native'

const jmap = nativeJmap(invoke)
const gmail = nativeGmail(invoke)
type Provider = 'gmail' | 'jmap'
const pageSize = 30
const button =
  'rounded-md border border-border-strong bg-surface px-3 py-1.5 text-sm font-medium hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2'
const primary = button + ' border-accent'
const input =
  'w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm text-foreground focus-visible:outline-2'
const label = 'grid gap-1.5 text-sm font-medium'
const muted = 'text-sm text-muted'

type Result<T> = { key: string; value?: T; error?: true }

function useRemote<T>(key: string, run: () => Promise<T>): Result<T> {
  const [result, setResult] = useState<Result<T>>({ key: '' })
  const fn = useRef(run)
  useEffect(() => {
    fn.current = run
  }, [run])
  useEffect(() => {
    if (!key) return
    let active = true
    Promise.resolve()
      .then(() => fn.current())
      .then(
        (value) => {
          if (active) setResult({ key, value })
        },
        () => {
          if (active) setResult({ key, error: true })
        },
      )
    return () => {
      active = false
    }
  }, [key])
  return result.key === key ? result : { key }
}

function addresses(list?: NativeAddress[] | null): string {
  return (
    list
      ?.map(({ name, email }) => (name && name !== email ? `${name} <${email}>` : email))
      .join(', ') || 'Unknown sender'
  )
}
function when(date: string): string {
  const parsed = new Date(date)
  return Number.isNaN(parsed.valueOf()) ? '' : parsed.toLocaleString()
}
function messageText(message: NativeBody): string {
  if (message.textBody?.trim()) return message.textBody
  if (message.htmlBody) {
    try {
      return convert(message.htmlBody, {
        wordwrap: false,
        selectors: [
          { selector: 'a', options: { ignoreHref: true } },
          { selector: 'img', format: 'skip' },
        ],
        limits: { maxInputLength: 1_000_000, maxDepth: 60, maxChildNodes: 25000 },
      })
    } catch {
      /* Safe fallback for unsupported markup. */
    }
  }
  return message.preview || 'No readable body was returned.'
}

function Connect({
  client,
  complete,
  back,
  provider,
  setProvider,
}: {
  client: NativeJmap
  complete: (session: NativeSession) => void
  back: () => void
  provider: Provider
  setProvider?: (value: Provider) => void
}) {
  const [authMode, setAuthMode] = useState<NativeConnect['authMode']>('basic')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const busy = useRef(false)
  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy.current) return
    const form = event.currentTarget
    const data = new FormData(form)
    const passwordField = form.elements.namedItem('secret') as HTMLInputElement
    const password = passwordField.value
    passwordField.value = ''
    let serverUrl = ''
    const secret = provider === 'gmail' ? normalizeGmailPassword(password) : password
    if (!secret) {
      setError('Enter the 16-character Google app password, not your Google Account password.')
      return
    }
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
      const session = await client.connect({
        serverUrl,
        username: String(data.get('username') || '').trim(),
        password: secret,
        authMode: provider === 'gmail' ? 'basic' : authMode,
      })
      if (!session.accounts.length) {
        await client.disconnect()
        setError('The server did not return an accessible mail account.')
        return
      }
      complete(session)
    } catch {
      setError(
        provider === 'gmail'
          ? 'Could not connect to Gmail. Check your email and app password. Your account may not allow app passwords.'
          : 'Could not connect. Check the JMAP session URL and your app password or API token.',
      )
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  return (
    <main className="grid h-full overflow-auto place-items-center px-6 py-10">
      <div className="w-full max-w-md grid gap-5">
        <header>
          <p className="text-xs uppercase tracking-widest text-muted">inlark · Rust desktop</p>
          <h1 className="mt-1 text-2xl font-semibold">
            {provider === 'gmail' ? 'Connect Gmail' : 'Connect a JMAP account'}
          </h1>
          <p className={muted + ' mt-2'}>
            {provider === 'gmail'
              ? 'Use a Google app password. Two-Step Verification must be on, and some managed accounts don’t allow app passwords.'
              : 'Use the session URL from your mail provider.'}{' '}
            Credentials stay in memory for this session and are never saved.
          </p>
        </header>
        <form className="grid gap-4" onSubmit={connect} autoComplete="off">
          {setProvider && (
            <label className={label}>
              Provider
              <select
                className={input}
                value={provider}
                disabled={pending}
                onChange={(e) => {
                  setProvider(e.target.value === 'jmap' ? 'jmap' : 'gmail')
                  setError('')
                }}
              >
                <option value="gmail">Gmail</option>
                <option value="jmap">Other JMAP provider</option>
              </select>
            </label>
          )}
          {provider === 'jmap' && (
            <>
              <label className={label}>
                JMAP session URL
                <input
                  className={input}
                  name="serverUrl"
                  type="url"
                  placeholder="https://mail.example.net/jmap/session"
                  maxLength={2048}
                  required
                  disabled={pending}
                />
              </label>
              <label className={label}>
                Authentication
                <select
                  className={input}
                  disabled={pending}
                  value={authMode}
                  onChange={(e) => setAuthMode(e.target.value === 'bearer' ? 'bearer' : 'basic')}
                >
                  <option value="basic">Username and app password</option>
                  <option value="bearer">API token (Bearer)</option>
                </select>
              </label>
            </>
          )}
          {(provider === 'gmail' || authMode === 'basic') && (
            <label className={label}>
              {provider === 'gmail' ? 'Gmail address' : 'Username'}
              <input
                key={provider}
                type={provider === 'gmail' ? 'email' : 'text'}
                className={input}
                name="username"
                maxLength={320}
                required
                disabled={pending}
                autoComplete="off"
                spellCheck={false}
              />
            </label>
          )}
          <label className={label}>
            {provider === 'gmail'
              ? 'Google app password'
              : authMode === 'basic'
                ? 'App password'
                : 'API token'}
            <input
              key={provider + authMode}
              className={input}
              name="secret"
              type="password"
              maxLength={4096}
              autoComplete="off"
              required
              disabled={pending}
            />
          </label>
          {error && (
            <p role="alert" className={muted}>
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button className={primary} disabled={pending} type="submit">
              {pending ? 'Connecting…' : 'Connect'}
            </button>
            <button className={button} disabled={pending} type="button" onClick={back}>
              Back to sample inbox
            </button>
          </div>
        </form>
        <p className={muted}>
          This test workspace supports plain-text reading and sending. For attachments, rich
          compose, or offline drafts, use Electron.
        </p>
      </div>
    </main>
  )
}

function Composer({
  client,
  accountId,
  identities,
  close,
  onSent,
  busyChange,
}: {
  client: NativeJmap
  accountId: string
  identities: NativeIdentity[]
  close: () => void
  onSent: (text: string) => void
  busyChange: (busy: boolean) => void
}) {
  const [identity, setIdentity] = useState(identities[0]?.id || '')
  const [recipient, setRecipient] = useState('')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [status, setStatus] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const sending = useRef(false)
  const recipients = parseRecipients(recipient)
  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!recipients || !identity || !body.trim() || uncertain) {
      setStatus('Choose a sender and enter at least one valid address and a message.')
      return
    }
    setStatus('')
    setConfirm(true)
  }
  async function send() {
    if (sending.current || uncertain || !confirm || !recipients || !identity || !body.trim()) return
    sending.current = true
    setBusy(true)
    busyChange(true)
    try {
      const result = await client.send(accountId, identity, recipients, subject, body)
      if (result.status === 'submitted') onSent(sendStatus(result))
      else {
        setUncertain(result.status === 'uncertain')
        setStatus(sendStatus(result))
      }
    } catch {
      // A lost IPC response is ambiguous too. Never offer an automatic retry.
      setUncertain(true)
      setStatus('No submission response was received. Check Sent or Outbox before sending again.')
    } finally {
      sending.current = false
      setBusy(false)
      busyChange(false)
      setConfirm(false)
    }
  }
  return (
    <section aria-label="Compose message" className="flex min-w-0 flex-col gap-4 overflow-auto p-5">
      <header className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">New message</h2>
          <p className={muted}>Plain text · Not saved as a draft</p>
        </div>
        <button
          className={button}
          type="button"
          disabled={busy}
          onClick={() => {
            if (!(recipient || subject || body) || window.confirm('Discard this unsaved message?'))
              close()
          }}
        >
          Discard
        </button>
      </header>
      <form className="grid gap-3" onSubmit={review}>
        <fieldset className="grid gap-3" disabled={confirm || busy || uncertain}>
          <label className={label}>
            From
            <select
              className={input}
              value={identity}
              onChange={(e) => setIdentity(e.target.value)}
              required
            >
              {identities.length === 0 && <option value="">No sending identity</option>}
              {identities.map((i) => (
                <option key={i.id} value={i.id}>
                  {addresses([i])}
                </option>
              ))}
            </select>
          </label>
          <label className={label}>
            To
            <input
              className={input}
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              placeholder="Comma-separated email addresses"
              maxLength={10000}
              required
            />
          </label>
          <label className={label}>
            Subject
            <input
              className={input}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              maxLength={500}
            />
          </label>
          <label className={label}>
            Message
            <textarea
              className={input + ' min-h-40 resize-y'}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              maxLength={100000}
              required
            />
          </label>
        </fieldset>
        {!confirm && (
          <button
            className={primary + ' justify-self-start'}
            type="submit"
            disabled={!identities.length || busy || uncertain}
          >
            Review send
          </button>
        )}
        {confirm && (
          <div className="rounded-md border border-border-strong bg-sidebar p-3" aria-live="polite">
            <p className="mb-2 break-words text-sm">
              Send to {recipients?.map((r) => r.email).join(', ')}?
            </p>
            <div className="flex gap-2">
              <button className={primary} type="button" disabled={busy} onClick={() => void send()}>
                {busy ? 'Submitting…' : 'Send message'}
              </button>
              <button
                className={button}
                type="button"
                disabled={busy}
                onClick={() => setConfirm(false)}
              >
                Keep editing
              </button>
            </div>
          </div>
        )}
        {status && (
          <p role="alert" className={muted}>
            {status}
          </p>
        )}
      </form>
    </section>
  )
}

function Mail({
  client,
  session,
  leave,
  provider,
}: {
  client: NativeJmap
  session: NativeSession
  leave: () => void
  provider: Provider
}) {
  const [accountId, setAccountId] = useState(
    session.accounts.find((a) => a.id === session.primaryAccountId)?.id ??
      session.accounts[0]?.id ??
      '',
  )
  const [folder, setFolder] = useState('')
  const [page, setPage] = useState(0)
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [compose, setCompose] = useState(false)
  const [sendBusy, setSendBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [disconnecting, setDisconnecting] = useState(false)
  const account = session.accounts.find((a) => a.id === accountId)
  const folderResult = useRemote<NativeFolder[]>(JSON.stringify([accountId, refresh]), async () =>
    (await client.mailboxes(accountId)).mailboxes.sort(
      (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
    ),
  )
  const folders = folderResult.value ?? []
  const folderId = chooseFolder(folders, folder)
  const list = useRemote<NativeList>(
    folderId ? JSON.stringify([accountId, folderId, page, refresh, search]) : '',
    () => client.query(accountId, folderId, page * pageSize, pageSize, search || undefined),
  )
  const message = useRemote<NativeBody>(
    selected ? JSON.stringify([accountId, selected, refresh]) : '',
    () => client.message(accountId, selected),
  )
  const identities = useRemote<NativeIdentity[]>(
    account?.isReadOnly === false && compose ? accountId : '',
    () => client.identities(accountId),
  )
  const title = folders.find((f) => f.id === folderId)?.name ?? 'Mailbox'

  function applySearch(text: string) {
    setSearch(text.trim())
    setPage(0)
    setSelected('')
  }
  function switchFolder(id: string) {
    setFolder(id)
    setSearchInput('')
    applySearch('')
  }
  async function disconnect() {
    if (
      disconnecting ||
      sendBusy ||
      (compose && !window.confirm('Disconnect and discard your unsaved message?'))
    )
      return
    setDisconnecting(true)
    try {
      await client.disconnect()
      leave()
    } catch {
      setNotice('Could not confirm disconnection. Close this window to end the session.')
      setDisconnecting(false)
    }
  }

  return (
    <main className="flex h-full min-h-0 flex-col">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border-strong bg-sidebar px-4 py-2.5">
        <div>
          <h1 className="text-base font-semibold">
            inlark <span className={muted}>· Rust mail</span>
          </h1>
          <p className="text-xs text-muted">
            {client === gmail || client === jmap
              ? provider === 'gmail'
                ? 'Gmail · Session only'
                : 'JMAP · Session only'
              : 'Fixture UI test · No real mail'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            className={button}
            onClick={() => setRefresh((n) => n + 1)}
            disabled={disconnecting}
          >
            Refresh
          </button>
          <button
            className={primary}
            onClick={() => {
              setNotice('')
              setCompose(true)
            }}
            disabled={account?.isReadOnly !== false || compose || disconnecting}
          >
            Compose
          </button>
          <button
            className={button}
            onClick={() => void disconnect()}
            disabled={sendBusy || disconnecting}
          >
            {disconnecting ? 'Disconnecting…' : 'Disconnect'}
          </button>
        </div>
      </header>
      {notice && (
        <p role="status" className="border-b border-border-strong px-4 py-2 text-sm">
          {notice}
        </p>
      )}
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(8rem,0.65fr)_minmax(12rem,1.1fr)_minmax(16rem,1.55fr)]">
        <aside
          aria-label="Mail accounts and folders"
          className="min-w-0 overflow-auto border-r border-border-strong bg-sidebar p-3"
        >
          <label className={label}>
            Account
            <select
              className={input}
              value={accountId}
              disabled={compose || disconnecting}
              onChange={(e) => {
                setAccountId(e.target.value)
                switchFolder('')
              }}
            >
              {session.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          {account?.isReadOnly && <p className={muted + ' mt-2'}>Read-only account</p>}
          <nav className="mt-4 grid gap-0.5" aria-label="Folders">
            {folders.map((item) => (
              <button
                key={item.id}
                aria-current={item.id === folderId ? 'page' : undefined}
                className={
                  'flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-hover ' +
                  (item.id === folderId ? 'bg-hover font-semibold' : '')
                }
                onClick={() => switchFolder(item.id)}
              >
                <span className="truncate">{item.name}</span>
                {item.unreadEmails > 0 && (
                  <span className="text-xs text-muted">{item.unreadEmails}</span>
                )}
              </button>
            ))}
            {!folders.length && (
              <p className={muted}>
                {folderResult.error
                  ? 'Could not load folders. Try Refresh.'
                  : folderResult.value
                    ? 'No folders.'
                    : 'Loading folders…'}
              </p>
            )}
          </nav>
        </aside>
        <section
          aria-label={title}
          className="flex min-h-0 min-w-0 flex-col border-r border-border-strong"
        >
          <h2 className="truncate border-b border-border-strong px-3 py-2 font-semibold">
            {title}
          </h2>
          {folderId && (
            <form
              className="flex flex-wrap gap-1.5 border-b border-border-strong p-2"
              onSubmit={(e) => {
                e.preventDefault()
                applySearch(searchInput)
              }}
            >
              <input
                className={input + ' min-w-24 flex-1'}
                type="search"
                aria-label="Search this folder"
                placeholder="Search this folder"
                value={searchInput}
                maxLength={250}
                onChange={(e) => setSearchInput(e.target.value)}
              />
              <button className={button} type="submit">
                Search
              </button>
              {search && (
                <button
                  className={button}
                  type="button"
                  onClick={() => {
                    setSearchInput('')
                    applySearch('')
                  }}
                >
                  Clear
                </button>
              )}
            </form>
          )}
          <div className="min-h-0 flex-1 overflow-auto">
            {list.value?.emails.map((item) => (
              <button
                key={item.id}
                aria-pressed={selected === item.id}
                className={
                  'block w-full border-b border-border-strong p-3 text-left hover:bg-hover ' +
                  (selected === item.id ? 'bg-hover' : '')
                }
                onClick={() => setSelected(item.id)}
              >
                <span className="block truncate text-xs text-muted">{addresses(item.from)}</span>
                <span className="block truncate text-sm font-medium">
                  {item.subject || '(No subject)'}
                </span>
                <span className="block truncate text-xs text-muted">{item.preview ?? ''}</span>
              </button>
            ))}
            {folderId && !list.value?.emails.length && (
              <p className={muted + ' p-3'}>
                {list.error
                  ? 'Could not load messages. Try Refresh.'
                  : list.value
                    ? 'No messages on this page.'
                    : 'Loading messages…'}
              </p>
            )}
          </div>
          {folderId && (
            <footer className="flex flex-wrap items-center justify-between gap-1.5 border-t border-border-strong p-2">
              <button
                className={button}
                disabled={page === 0}
                onClick={() => {
                  setPage((n) => Math.max(0, n - 1))
                  setSelected('')
                }}
              >
                Previous
              </button>
              <span className="text-xs text-muted">Page {page + 1}</span>
              <button
                className={button}
                disabled={
                  !list.value?.emails.length ||
                  (list.value.total != null
                    ? (page + 1) * pageSize >= list.value.total
                    : list.value.emails.length < pageSize)
                }
                onClick={() => {
                  setPage((n) => n + 1)
                  setSelected('')
                }}
              >
                Next
              </button>
            </footer>
          )}
        </section>
        {compose ? (
          identities.value ? (
            <Composer
              client={client}
              accountId={accountId}
              identities={identities.value}
              close={() => setCompose(false)}
              busyChange={setSendBusy}
              onSent={(text) => {
                setNotice(text)
                setCompose(false)
                setRefresh((n) => n + 1)
              }}
            />
          ) : (
            <section className="p-5">
              <p className={muted}>
                {identities.error
                  ? 'No sending identities could be loaded.'
                  : 'Loading identities…'}
              </p>
              <button className={button + ' mt-3'} onClick={() => setCompose(false)}>
                Close compose
              </button>
            </section>
          )
        ) : (
          <article className="min-w-0 overflow-auto p-5" aria-label="Message reader">
            {message.value ? (
              <>
                <header className="mb-4 grid gap-1.5 border-b border-border-strong pb-4">
                  <h2 className="break-words text-xl font-semibold">
                    {message.value.subject || '(No subject)'}
                  </h2>
                  <p className={muted + ' break-words'}>From: {addresses(message.value.from)}</p>
                  {!!message.value.to?.length && (
                    <p className={muted + ' break-words'}>To: {addresses(message.value.to)}</p>
                  )}
                  <p className={muted}>{when(message.value.receivedAt)}</p>
                  {message.value.hasAttachment && (
                    <p className={muted}>
                      Attachments are not available in the Rust workspace yet.
                    </p>
                  )}
                </header>
                <div className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                  {messageText(message.value)}
                </div>
              </>
            ) : (
              <p className={muted}>
                {message.error
                  ? 'Could not load this message. Try Refresh.'
                  : selected
                    ? 'Loading message…'
                    : 'Choose a message to read.'}
              </p>
            )}
          </article>
        )}
      </div>
    </main>
  )
}

export function JmapWorkspace({ back, client }: { back: () => void; client?: NativeJmap }) {
  const [session, setSession] = useState<NativeSession | null>(null)
  const [provider, setProvider] = useState<Provider>(client ? 'jmap' : 'gmail')
  const active = client ?? (provider === 'gmail' ? gmail : jmap)
  return session ? (
    <Mail client={active} session={session} provider={provider} leave={() => setSession(null)} />
  ) : (
    <Connect
      client={active}
      provider={provider}
      setProvider={client ? undefined : setProvider}
      complete={setSession}
      back={back}
    />
  )
}
