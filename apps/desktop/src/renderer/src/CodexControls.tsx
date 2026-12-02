import { invoke } from '@tauri-apps/api/core'
import {
  ArrowUpRight,
  Check,
  Mail,
  RefreshCw,
  Reply,
  Settings,
  ShieldCheck,
  Sparkles,
  Terminal,
  X,
} from '@inlark/ui/icons'
import './codex-settings.css'
import './codex-command.css'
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
  const [showEmailPreview, setShowEmailPreview] = useState(false)
  const replyLock = useRef(false)
  const emailGeneration = useRef(0)
  const hasEmailScope = useRef(false)
  const clearEmailScope = useCallback(() => {
    if (!hasEmailScope.current) return
    hasEmailScope.current = false
    emailGeneration.current++
    setEmail(null)
    setIncludeEmail(false)
    setShowEmailPreview(false)
    setReplySource(null)
    setResponse('')
    setText('')
    setRunError('')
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
        setShowEmailPreview(false)
        setReplySource(null)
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
    setShowEmailPreview(false)
    setReplySource(null)
    setRunError('')
    if (response) setText('')
    setResponse('')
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
    try {
      const result = await invoke<string>('codex_run', {
        prompt: text.trim(),
        ...(attached ? { emailContext: attached.context } : {}),
      })
      if (generation !== emailGeneration.current) return
      setResponse(result)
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
      setShowEmailPreview(false)
      setResponse('')
      setText('')
    } catch (err) {
      setRunError(err instanceof Error ? err.message : errorText(err))
    } finally {
      setPreparingReply(false)
      replyLock.current = false
    }
  }

  function closeCommandBar() {
    setExpanded(false)
    requestAnimationFrame(() => dock.current?.focus({ preventScroll: true }))
  }

  function removeEmail() {
    hasEmailScope.current = false
    setEmail(null)
    setIncludeEmail(false)
    setShowEmailPreview(false)
    setReplySource(null)
    setResponse('')
    setRunError('')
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
            className="codex-command flex max-w-full flex-col rounded-xl border border-border-strong bg-surface shadow-2xl"
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return
              e.preventDefault()
              e.stopPropagation()
              closeCommandBar()
            }}
          >
            {email && (
              <>
                <div className="flex min-w-0 items-center gap-1.5 border-b border-border px-2 py-1">
                  <button
                    type="button"
                    aria-label="Include this email with the prompt"
                    aria-pressed={includeEmail}
                    title={
                      includeEmail
                        ? 'Stop sharing this email'
                        : 'Include this email with the prompt'
                    }
                    disabled={blocked}
                    className="codex-command-context"
                    onClick={() => setIncludeEmail((value) => !value)}
                  >
                    {includeEmail ? (
                      <Check size={12} aria-hidden />
                    ) : (
                      <Mail size={12} aria-hidden />
                    )}
                    {includeEmail ? 'Email included' : 'Include email'}
                  </button>
                  <button
                    type="button"
                    className="min-w-0 flex-1 truncate px-0.5 text-left text-[11px] text-muted hover:text-strong focus-visible:outline-2"
                    title={email.context.subject || '(No subject)'}
                    aria-label="Preview email context"
                    aria-expanded={showEmailPreview}
                    onClick={() => setShowEmailPreview((value) => !value)}
                  >
                    {email.context.subject || '(No subject)'}
                  </button>
                  <button
                    type="button"
                    aria-label="Remove selected email"
                    className="codex-command-icon"
                    disabled={blocked}
                    onClick={removeEmail}
                  >
                    <X size={12} aria-hidden />
                  </button>
                </div>
                {showEmailPreview && (
                  <div className="max-h-30 overflow-auto border-b border-border px-3 py-2 text-[11px] text-muted">
                    <p>Only this email’s text and sender are included. No attachments.</p>
                    <p className="mt-1 break-words">
                      <strong className="font-medium">Subject:</strong>{' '}
                      {email.context.subject || '(No subject)'}
                    </p>
                    <p className="break-words">
                      <strong className="font-medium">From:</strong>{' '}
                      {email.context.from || 'Not provided'}
                    </p>
                    <p className="mt-1 break-words whitespace-pre-wrap">
                      {email.context.text || 'This message has no text to share.'}
                    </p>
                    {email.context.truncated && (
                      <p className="mt-1">Long fields are clipped to this preview.</p>
                    )}
                  </div>
                )}
              </>
            )}
            {response && (
              <div className="border-b border-border">
                <div
                  role="status"
                  className="max-h-40 overflow-auto px-3 pt-2.5 pb-2 text-xs leading-relaxed break-words whitespace-pre-wrap"
                >
                  {response}
                </div>
                {replySource?.openReply && (
                  <button
                    type="button"
                    className="mx-3 mb-2 inline-flex items-center gap-1 text-[11px] font-medium text-primary focus-visible:outline-2 disabled:opacity-40"
                    disabled={blocked}
                    onClick={() => void useReply()}
                  >
                    <Reply size={12} aria-hidden /> Use as reply draft
                  </button>
                )}
              </div>
            )}
            {(runError || bytes > 4_000) && (
              <p
                role="alert"
                className="border-b border-border px-3 py-1.5 text-[11px] text-danger"
              >
                {runError || 'Prompt exceeds 4,000 bytes.'}
              </p>
            )}
            <form
              className="flex min-w-0 items-end gap-0.5 px-2 py-1"
              onSubmit={(e) => {
                e.preventDefault()
                void run()
              }}
            >
              <textarea
                ref={input}
                aria-label="Codex prompt"
                placeholder={running ? 'Thinking…' : 'Ask Codex…'}
                className="codex-command-input min-w-0 flex-1 bg-transparent px-1.5 py-1.5 text-[13px] focus:outline-none"
                rows={1}
                maxLength={4000}
                value={running ? '' : text}
                disabled={running || preparingReply}
                onChange={(e) => setText(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
                  e.preventDefault()
                  void run()
                }}
              />
              <button
                type="submit"
                aria-label="Run prompt"
                title="Run prompt (Enter)"
                disabled={blocked || !bytes || bytes > 4_000}
                className="codex-command-icon codex-command-submit"
              >
                {running ? (
                  <RefreshCw size={15} className="motion-safe:animate-spin" aria-hidden />
                ) : (
                  <ArrowUpRight size={16} aria-hidden />
                )}
              </button>
              <button
                type="button"
                aria-label="Close Codex command bar"
                title="Close (Esc)"
                onClick={closeCommandBar}
                className="codex-command-icon"
              >
                <X size={14} aria-hidden />
              </button>
            </form>
            {running && (
              <span role="status" className="sr-only">
                Codex is working
              </span>
            )}
          </section>
        )}
        {!(enabled && expanded) && (
          <div className="flex items-center rounded-xl border border-border-strong bg-surface p-0.5 shadow-lg">
            <button
              type="button"
              ref={dock}
              aria-label={enabled ? 'Open Codex command bar' : 'Set up Codex'}
              title={enabled ? (running ? 'Codex working…' : 'Ask Codex') : 'Set up Codex'}
              aria-expanded={enabled ? false : undefined}
              aria-haspopup={!enabled ? 'dialog' : undefined}
              className={grip + ' text-primary'}
              onClick={() => {
                if (enabled) {
                  setExpanded(true)
                  requestAnimationFrame(() => input.current?.focus())
                } else {
                  dialog.current?.showModal()
                  setConfirm(false)
                  void check()
                }
              }}
            >
              <Sparkles size={18} aria-hidden />
            </button>
            {enabled && (
              <button
                type="button"
                aria-label="Settings"
                title="Codex settings"
                className={grip}
                onClick={() => {
                  dialog.current?.showModal()
                  setConfirm(false)
                  void check()
                }}
              >
                <Settings size={17} aria-hidden />
              </button>
            )}
          </div>
        )}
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
