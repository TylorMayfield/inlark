import { invoke } from '@tauri-apps/api/core'
import { ArrowUpRight, RefreshCw, Settings, ShieldCheck, Terminal, X } from '@inlark/ui/icons'
import './codex-settings.css'
import { useEffect, useRef, useState, type ReactNode } from 'react'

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
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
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
        setText('')
        setResponse('')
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

  async function run() {
    if (!enabled || !text.trim() || settingsLock.current || runLock.current || bytes > 4_000) return
    runLock.current = true
    setRunning(true)
    setRunError('')
    setResponse('')
    try {
      setResponse(await invoke<string>('codex_run', { prompt: text.trim() }))
    } catch (error) {
      setRunError(errorText(error))
    } finally {
      runLock.current = false
      setRunning(false)
    }
  }

  const bytes = new TextEncoder().encode(text.trim()).length
  const blocked = busy || checking || running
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
      {children}
      <div className="fixed right-4 bottom-13 z-40 flex max-w-[calc(100%-2rem)] flex-col items-end gap-2">
        {enabled && expanded && (
          <section
            aria-label="Codex command bar"
            className="max-h-[calc(100dvh-7rem)] w-95 max-w-full space-y-3 overflow-auto rounded-xl border border-border-strong bg-surface p-3 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold">Ask Codex</h2>
                <p className={subtle}>
                  Only the text you send is shared with Codex. No mailbox data is added.
                </p>
              </div>
              <button
                type="button"
                className={grip + ' size-7'}
                aria-label="Close Codex command bar"
                onClick={() => setExpanded(false)}
              >
                <X size={14} aria-hidden />
              </button>
            </div>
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
                placeholder="What would you like help with?"
                value={text}
                onChange={(e) => setText(e.currentTarget.value)}
                className="block w-full resize-y rounded-md border border-border-strong bg-raised p-2 text-sm focus-visible:outline-2"
                rows={3}
                maxLength={4000}
              />
              <div className="flex items-center justify-end gap-2">
                {bytes > 4000 && (
                  <p role="alert" className={subtle}>
                    Prompt exceeds 4,000 bytes.
                  </p>
                )}
                <button
                  type="submit"
                  disabled={blocked || !bytes || bytes > 4_000}
                  className={button + ' inline-flex items-center gap-1.5'}
                >
                  <ArrowUpRight size={14} aria-hidden />{' '}
                  {running ? 'Waiting for Codex…' : 'Run prompt'}
                </button>
              </div>
            </form>
            {runError && (
              <p role="alert" className={subtle}>
                {runError}
              </p>
            )}
            {response && (
              <div
                role="status"
                className="max-h-52 overflow-auto rounded-md border border-border-strong bg-raised p-2 text-sm break-words whitespace-pre-wrap"
              >
                {response}
              </div>
            )}
          </section>
        )}
        <div className="flex items-center rounded-xl border border-border-strong bg-surface p-0.5 shadow-lg">
          {enabled && (
            <button
              type="button"
              aria-label="Open Codex command bar"
              aria-expanded={expanded}
              className={grip + ' w-auto px-2.5 text-xs font-semibold'}
              onClick={() => {
                setExpanded((value) => !value)
                if (!expanded) requestAnimationFrame(() => input.current?.focus())
              }}
            >
              Ask Codex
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
              <span>Only your prompt is sent. inlark doesn’t attach email or project data.</span>
            </p>
          </div>
        </div>
      </dialog>
    </>
  )
}
