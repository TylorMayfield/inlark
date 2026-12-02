import { invoke } from '@tauri-apps/api/core'
import {
  ArrowUpRight,
  FileText,
  Mail,
  RefreshCw,
  Reply,
  Settings,
  ShieldCheck,
  Terminal,
  X,
} from '@inlark/ui/icons'
import './codex-settings.css'
import { CodexEmailBridge, type CodexEmailSelection } from './codex-email'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'

type Status = {
  installed: boolean
  version: string | null
  auth: 'signedIn' | 'signedOut' | 'unknown' | 'unchecked'
  update: boolean
}
const button =
  'rounded-md border border-border-strong bg-raised px-3 py-2 text-xs font-medium hover:bg-hover focus-visible:outline-2 disabled:opacity-40'
const subtle = 'text-xs text-muted'

function errorText(error: unknown) {
  return typeof error === 'string' && error.length < 240
    ? error
    : 'Could not complete the Codex operation.'
}

export function CodexControls({ children }: { children: ReactNode }) {
  const [enabled, setEnabled] = useState<boolean>()
  const [status, setStatus] = useState<Status>()
  const [checking, setChecking] = useState(false)
  const [settingsError, setSettingsError] = useState('')
  const [settingsNotice, setSettingsNotice] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [running, setRunning] = useState(false)
  const [text, setText] = useState('')
  const [response, setResponse] = useState('')
  const [runError, setRunError] = useState('')
  const [email, setEmail] = useState<CodexEmailSelection | null>(null)
  const [includeEmail, setIncludeEmail] = useState(false)
  const [replySource, setReplySource] = useState<CodexEmailSelection | null>(null)
  const [preparingReply, setPreparingReply] = useState(false)
  const [requestKind, setRequestKind] = useState('')
  const [completedKind, setCompletedKind] = useState('')
  const replyLock = useRef(false)
  const emailGeneration = useRef(0)
  const hasEmailScope = useRef(false)
  const clearEmailScope = useCallback(() => {
    if (!hasEmailScope.current) return
    hasEmailScope.current = false
    emailGeneration.current++
    setEmail(null)
    setIncludeEmail(false)
    setReplySource(null)
    setResponse('')
    setText('')
    setRunError('')
    setRequestKind('')
    setCompletedKind('')
    setExpanded(false)
  }, [])
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const dock = useRef<HTMLButtonElement>(null)
  const settingsLock = useRef(false)
  const runLock = useRef(false)

  async function loadEnabled() {
    setEnabled(await invoke<boolean>('codex_enabled'))
  }

  useEffect(() => {
    let live = true
    void invoke<boolean>('codex_enabled').then(
      (value) => {
        if (live) setEnabled(value)
      },
      () => {
        if (live) setSettingsError('Could not load the Codex setting.')
      },
    )
    return () => {
      live = false
    }
  }, [])

  async function check() {
    if (settingsLock.current || runLock.current) return
    settingsLock.current = true
    setSettingsError('')
    setChecking(true)
    try {
      await loadEnabled()
      setStatus(await invoke<Status>('codex_status'))
    } catch (error) {
      setStatus(undefined)
      setSettingsError(errorText(error))
    } finally {
      settingsLock.current = false
      setChecking(false)
    }
  }

  async function preference(value: boolean) {
    if (settingsLock.current || runLock.current) return
    settingsLock.current = true
    setBusy(true)
    setSettingsError('')
    try {
      await invoke('codex_set_enabled', { enabled: value })
      setEnabled(value)
      if (!value) {
        hasEmailScope.current = false
        setText('')
        setResponse('')
        setEmail(null)
        setIncludeEmail(false)
        setReplySource(null)
        setRequestKind('')
        setCompletedKind('')
        setRunError('')
        setExpanded(false)
      }
    } catch (error) {
      setSettingsError(errorText(error))
    } finally {
      settingsLock.current = false
      setBusy(false)
    }
  }

  async function update() {
    if (!confirm || !status?.update || settingsLock.current || runLock.current) return
    settingsLock.current = true
    setBusy(true)
    setConfirm(false)
    setSettingsError('')
    setSettingsNotice('')
    try {
      setStatus(await invoke<Status>('codex_update'))
      setSettingsNotice('Update finished. The version above reflects the installed CLI.')
    } catch (error) {
      setStatus(undefined)
      setSettingsError(errorText(error))
    } finally {
      settingsLock.current = false
      setBusy(false)
    }
  }

  function askAbout(source: CodexEmailSelection) {
    if (runLock.current || replyLock.current) return
    hasEmailScope.current = true
    setEmail(source)
    setIncludeEmail(false)
    setReplySource(null)
    setRunError('')
    setResponse('')
    setCompletedKind('')
    if (requestKind) setText('')
    setRequestKind('')
    setExpanded(true)
    requestAnimationFrame(() => input.current?.focus())
  }

  async function run() {
    if (
      !enabled ||
      !text.trim() ||
      settingsLock.current ||
      runLock.current ||
      replyLock.current ||
      bytes > 4_000
    )
      return
    const attached = includeEmail ? email : null
    if (requestKind && !attached) return
    if (attached && !attached.isCurrent()) {
      setRunError('Reopen that email before sharing it, or remove it to run without context.')
      return
    }
    const generation = emailGeneration.current
    runLock.current = true
    setRunning(true)
    setRunError('')
    setResponse('')
    setReplySource(null)
    setCompletedKind('')
    try {
      const result = await invoke<string>('codex_run', {
        prompt: text.trim(),
        ...(attached ? { emailContext: attached.context } : {}),
      })
      if (generation !== emailGeneration.current) return
      setResponse(result)
      setCompletedKind(requestKind)
      setReplySource(attached?.openReply ? attached : null)
    } catch (error) {
      if (generation === emailGeneration.current) setRunError(errorText(error))
    } finally {
      runLock.current = false
      setRunning(false)
    }
  }

  async function useReply() {
    if (!replySource?.openReply || replyLock.current || runLock.current) return
    replyLock.current = true
    setPreparingReply(true)
    setRunError('')
    try {
      await replySource.openReply(response)
      hasEmailScope.current = false
      setExpanded(false)
      setReplySource(null)
      setEmail(null)
      setIncludeEmail(false)
      setResponse('')
      setText('')
      setRequestKind('')
      setCompletedKind('')
    } catch (err) {
      setRunError(err instanceof Error ? err.message : errorText(err))
    } finally {
      setPreparingReply(false)
      replyLock.current = false
    }
  }

  function quickAction(kind: 'Summary' | 'Reply draft') {
    setRequestKind(kind)
    setText(
      kind === 'Summary'
        ? 'Summarize this email in a few bullets. Highlight any deadlines and what I need to do next.'
        : 'Write a concise, natural reply to this email. Do not invent facts or commitments. Return only the reply body.',
    )
    setRunError('')
    input.current?.focus()
  }

  function closeCommandBar() {
    setExpanded(false)
    requestAnimationFrame(() => dock.current?.focus({ preventScroll: true }))
  }

  function removeEmail() {
    hasEmailScope.current = false
    setEmail(null)
    setIncludeEmail(false)
    setReplySource(null)
    setCompletedKind('')
    setResponse('')
    setRunError('')
    if (requestKind) setText('')
    setRequestKind('')
  }

  const bytes = new TextEncoder().encode(text.trim()).length
  const blocked = busy || checking || running || preparingReply
  const auth =
    status?.auth === 'signedIn'
      ? 'Signed in'
      : status?.auth === 'signedOut'
        ? 'Not signed in'
        : 'Not verified'
  const readiness = !enabled
    ? 'Disabled'
    : !status
      ? 'Status unchecked'
      : !status.installed
        ? 'CLI not found'
        : status.auth === 'signedIn'
          ? 'Active'
          : 'Not active'
  const grip =
    'inline-grid size-9 place-items-center rounded-lg text-muted hover:bg-hover hover:text-foreground focus-visible:outline-2'
  return (
    <>
      <CodexEmailBridge.Provider value={{ enabled: enabled === true, askAbout, clearEmailScope }}>
        {children}
      </CodexEmailBridge.Provider>
      <div className="fixed right-4 bottom-13 z-40 flex max-w-[calc(100%-2rem)] flex-col items-end gap-2">
        {enabled && expanded && (
          <section
            aria-label="Codex command bar"
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return
              e.preventDefault()
              e.stopPropagation()
              closeCommandBar()
            }}
            className="flex max-h-[calc(100dvh-7rem)] w-115 max-w-full flex-col overflow-hidden rounded-2xl border border-border-strong bg-surface shadow-2xl"
          >
            <header className="flex shrink-0 items-center gap-2.5 border-b border-border-strong px-4 py-3">
              <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-tint text-primary">
                <Terminal size={17} strokeWidth={1.6} aria-hidden />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold text-strong">Ask Codex</h2>
                <p className="truncate text-[11px] text-muted">
                  {running
                    ? 'Working in the background'
                    : email
                      ? 'One email selected'
                      : 'No email attached'}
                </p>
              </div>
              <button
                type="button"
                className={grip + ' size-7'}
                aria-label="Close Codex command bar"
                onClick={closeCommandBar}
              >
                <X size={14} aria-hidden />
              </button>
            </header>
            <div className="min-h-0 space-y-3 overflow-y-auto p-4">
              {email && (
                <div className="rounded-lg border border-border-strong bg-background/60">
                  <div className="flex items-start gap-2 px-3 py-2.5">
                    <Mail className="mt-0.5 shrink-0 text-muted" size={15} aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p
                        className="truncate text-xs font-medium text-strong"
                        title={email.context.subject}
                      >
                        {email.context.subject || '(No subject)'}
                      </p>
                      {email.context.from && (
                        <p
                          className="mt-0.5 truncate text-[11px] text-muted"
                          title={email.context.from}
                        >
                          {email.context.from}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      aria-label="Remove selected email"
                      disabled={blocked}
                      className={grip + ' size-6 disabled:opacity-40'}
                      onClick={removeEmail}
                    >
                      <X size={13} aria-hidden />
                    </button>
                  </div>
                  <div className="space-y-2 border-t border-border px-3 py-2.5">
                    <div className="flex items-center justify-between gap-3">
                      <label
                        htmlFor="codex-include-email"
                        className="text-xs font-medium text-foreground"
                      >
                        Include this email
                      </label>
                      <button
                        id="codex-include-email"
                        type="button"
                        className="codex-switch"
                        role="switch"
                        aria-checked={includeEmail}
                        disabled={blocked}
                        aria-label="Include this email with the prompt"
                        onClick={() => setIncludeEmail((value) => !value)}
                      >
                        <span aria-hidden />
                      </button>
                    </div>
                    <details className="text-[11px] text-muted">
                      <summary className="cursor-pointer focus-visible:outline-2">
                        Preview what’s shared
                      </summary>
                      <div className="mt-2 max-h-32 overflow-auto rounded-md border border-border bg-raised px-2 py-1.5 break-words whitespace-pre-wrap">
                        Subject: {email.context.subject || '(No subject)'}
                        {'\n'}
                        From: {email.context.from || 'Not provided'}
                        {'\n\n'}
                        {email.context.text || 'This message has no text to share.'}
                      </div>
                      {email.context.truncated && (
                        <p className="mt-1">Long fields are clipped to the preview shown.</p>
                      )}
                      <p className="mt-1">No attachments, other messages, or mailbox access.</p>
                    </details>
                  </div>
                </div>
              )}
              {email && (
                <div className="flex flex-wrap gap-1.5" aria-label="Codex email shortcuts">
                  <button
                    type="button"
                    className={button + ' flex items-center gap-1.5'}
                    disabled={blocked}
                    onClick={() => quickAction('Summary')}
                  >
                    <FileText size={12} aria-hidden /> Summarize
                  </button>
                  {email.openReply && (
                    <button
                      type="button"
                      className={button + ' flex items-center gap-1.5'}
                      disabled={blocked}
                      onClick={() => quickAction('Reply draft')}
                    >
                      <Reply size={12} aria-hidden /> Draft reply
                    </button>
                  )}
                </div>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void run()
                }}
                className="space-y-2"
              >
                <textarea
                  ref={input}
                  aria-label="Codex prompt"
                  placeholder={
                    email
                      ? 'What should Codex do with this email?'
                      : 'What would you like help with?'
                  }
                  value={text}
                  onChange={(e) => {
                    setText(e.currentTarget.value)
                    setRequestKind('')
                  }}
                  className="block w-full resize-y rounded-lg border border-border-strong bg-raised p-2.5 text-sm focus-visible:outline-2"
                  rows={2}
                  maxLength={4000}
                  disabled={running || preparingReply}
                />
                <div className="flex items-center justify-between gap-2">
                  <p className="min-w-0 text-[11px] text-muted">
                    {bytes > 4000
                      ? 'Prompt exceeds 4,000 bytes.'
                      : requestKind && !includeEmail
                        ? 'Include the email to run this shortcut.'
                        : includeEmail && email
                          ? 'Prompt + selected email'
                          : 'Prompt only'}
                  </p>
                  <button
                    type="submit"
                    disabled={
                      blocked || !bytes || bytes > 4_000 || (!!requestKind && !includeEmail)
                    }
                    className={
                      button +
                      ' inline-flex shrink-0 items-center gap-1.5 border-primary/40 text-primary'
                    }
                  >
                    <ArrowUpRight size={14} aria-hidden /> {running ? 'Working…' : 'Run prompt'}
                  </button>
                </div>
              </form>
              {runError && (
                <p role="alert" className="text-xs leading-relaxed text-danger">
                  {runError}
                </p>
              )}
              {response && (
                <div className="rounded-lg border border-border-strong bg-raised">
                  <div className="px-3 pt-2 text-[11px] font-semibold text-muted">
                    {completedKind || 'Codex response'}
                  </div>
                  <div
                    role="status"
                    className="max-h-44 overflow-auto px-3 py-2 text-sm break-words whitespace-pre-wrap"
                  >
                    {response}
                  </div>
                  {replySource?.openReply && completedKind !== 'Summary' && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-3 py-2">
                      <span className="text-[11px] text-muted">Nothing is sent from here.</span>
                      <button
                        type="button"
                        className={button + ' flex items-center gap-1.5'}
                        disabled={blocked}
                        onClick={() => void useReply()}
                      >
                        <Reply size={13} aria-hidden /> Use as reply draft
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>
        )}
        <div className="flex items-center rounded-xl border border-border-strong bg-surface p-0.5 shadow-lg">
          {enabled && (
            <button
              type="button"
              ref={dock}
              aria-label="Open Codex command bar"
              aria-expanded={expanded}
              className={grip + ' w-auto px-2.5 text-xs font-semibold'}
              onClick={() => {
                setExpanded((value) => !value)
                if (!expanded) requestAnimationFrame(() => input.current?.focus())
              }}
            >
              {running ? 'Codex working…' : 'Ask Codex'}
            </button>
          )}
          <button
            type="button"
            aria-label="Settings"
            title="Settings"
            className={grip}
            onClick={() => {
              dialog.current?.showModal()
              setConfirm(false)
              void check()
            }}
          >
            <Settings size={17} aria-hidden />
          </button>
        </div>
      </div>
      <dialog
        ref={dialog}
        aria-labelledby="codex-settings-title"
        className="codex-settings m-auto rounded-2xl border border-border-strong bg-surface text-foreground"
      >
        <div className="codex-settings-grid">
          <aside aria-label="Settings section" className="codex-settings-rail">
            <h2 id="codex-settings-title" className="px-2 text-sm font-semibold text-strong">
              Settings
            </h2>
            <div className="codex-settings-section" aria-current="page">
              <Terminal size={16} strokeWidth={1.7} aria-hidden />
              Codex
            </div>
          </aside>
          <div className="codex-settings-content">
            <button
              type="button"
              className={grip + ' codex-settings-close'}
              aria-label="Close Settings"
              onClick={() => dialog.current?.close()}
            >
              <X size={17} aria-hidden />
            </button>
            <header className="codex-settings-heading">
              <div className="codex-settings-mark" aria-hidden>
                <Terminal size={24} strokeWidth={1.65} />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-2xl leading-tight font-semibold tracking-tight text-strong">
                  Codex
                </h3>
                <p className="mt-1 text-sm text-muted">Use your local Codex CLI in inlark.</p>
              </div>
              <span className="codex-health" data-active={readiness === 'Active'}>
                <span aria-hidden />
                {readiness}
              </span>
            </header>
            <div className="codex-preference">
              <div>
                <label
                  htmlFor="codex-enable-switch"
                  className="block text-sm font-medium text-strong"
                >
                  Enable Codex
                </label>
                <p id="codex-enable-help" className="mt-1 text-xs leading-relaxed text-muted">
                  Show Ask Codex in the bottom-right corner.
                </p>
              </div>
              <button
                id="codex-enable-switch"
                className="codex-switch"
                type="button"
                role="switch"
                aria-checked={enabled ?? false}
                aria-describedby="codex-enable-help"
                disabled={blocked || enabled === undefined}
                onClick={() => void preference(!enabled)}
              >
                <span aria-hidden />
                <span className="sr-only">Enable Codex</span>
              </button>
            </div>

            <section aria-labelledby="codex-installation-title" className="mt-6">
              <h4 id="codex-installation-title" className="mb-2 text-xs font-semibold text-muted">
                Local installation
              </h4>
              <div className="codex-installation">
                <dl className="m-0 text-sm">
                  <div className="codex-install-row">
                    <dt>CLI version</dt>
                    <dd className="font-mono text-xs text-strong">
                      {checking
                        ? 'Checking…'
                        : (status?.version ?? (status ? 'Not found' : 'Not checked'))}
                    </dd>
                  </div>
                  <div className="codex-install-row">
                    <dt>Account</dt>
                    <dd className="text-strong">{checking ? 'Checking…' : auth}</dd>
                  </div>
                </dl>
                <div className="codex-install-actions">
                  <button
                    type="button"
                    className={button + ' inline-flex items-center gap-1.5'}
                    disabled={blocked}
                    onClick={() => void check()}
                  >
                    <RefreshCw size={13} aria-hidden /> Check status
                  </button>
                  {status?.update && !confirm && (
                    <button
                      type="button"
                      className={button}
                      disabled={blocked}
                      onClick={() => setConfirm(true)}
                    >
                      Update Codex
                    </button>
                  )}
                </div>
                {confirm && (
                  <div className="codex-install-confirm">
                    <p className={subtle}>
                      This may download and replace your installed Codex CLI.
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        className={button}
                        disabled={blocked}
                        onClick={() => void update()}
                      >
                        Confirm update
                      </button>
                      <button
                        type="button"
                        className={button}
                        disabled={blocked}
                        onClick={() => setConfirm(false)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
              {status && (!status.installed || status.auth === 'signedOut' || !status.update) && (
                <p className="mt-2 text-xs leading-relaxed text-muted">
                  {!status.installed
                    ? 'Install the Codex CLI, then check status again.'
                    : status.auth === 'signedOut'
                      ? 'Run codex login in your terminal, then check status again.'
                      : 'Use your original installer to update this copy of Codex.'}
                </p>
              )}
              {(settingsError || settingsNotice) && (
                <p
                  className="mt-2 text-xs leading-relaxed text-muted"
                  role={settingsError ? 'alert' : 'status'}
                >
                  {settingsError || settingsNotice}
                </p>
              )}
            </section>
            <p className="codex-privacy">
              <ShieldCheck size={15} strokeWidth={1.7} aria-hidden />
              <span>
                Codex can use an email you choose. Preview it before sharing; other mail stays out
                of the prompt.
              </span>
            </p>
          </div>
        </div>
      </dialog>
    </>
  )
}
