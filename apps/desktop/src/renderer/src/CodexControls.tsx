import { invoke } from '@tauri-apps/api/core'
import { ArrowUpRight, RefreshCw, Settings, X } from '@inlark/ui/icons'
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
      setSettingsNotice('The updater finished. The installed version is shown below.')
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
        className="m-auto w-120 max-w-[calc(100%-2rem)] rounded-xl border border-border-strong bg-surface p-5 text-foreground shadow-2xl backdrop:bg-black/35"
      >
        <header className="flex items-start justify-between gap-3 border-b border-border-strong pb-3">
          <div>
            <h2 id="codex-settings-title" className="text-lg font-semibold">
              Settings
            </h2>
            <p className={subtle}>Codex integration</p>
          </div>
          <button
            type="button"
            className={grip}
            aria-label="Close Settings"
            onClick={() => dialog.current?.close()}
          >
            <X size={17} aria-hidden />
          </button>
        </header>
        <div className="space-y-3 pt-4">
          <label className="flex items-center justify-between gap-4">
            <span>
              <span className="block text-sm font-semibold">Enable Codex</span>
              <span className={subtle}>Show the command bar in the bottom-right corner.</span>
            </span>
            <input
              type="checkbox"
              checked={enabled ?? false}
              disabled={blocked || enabled === undefined}
              onChange={(e) => void preference(e.currentTarget.checked)}
            />
          </label>
          <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-2 rounded-lg border border-border-strong p-3 text-xs">
            <dt className="text-muted">Integration</dt>
            <dd>{readiness}</dd>
            <dt className="text-muted">Installed CLI</dt>
            <dd>
              {checking ? 'Checking…' : status ? (status.version ?? 'Not found') : 'Not checked'}
            </dd>
            <dt className="text-muted">Sign-in</dt>
            <dd>{checking ? 'Checking…' : auth}</dd>
          </dl>
          {status && (!status.installed || status.auth === 'signedOut' || !status.update) && (
            <p className={subtle}>
              {!status.installed
                ? 'Install the Codex CLI, then check status again.'
                : status.auth === 'signedOut'
                  ? 'Run codex login in your terminal, then check status again.'
                  : 'In-app updating is unavailable for this install. Use the installer you originally used.'}
            </p>
          )}
          {settingsError && (
            <p role="alert" className={subtle}>
              {settingsError}
            </p>
          )}
          {settingsNotice && (
            <p role="status" className={subtle}>
              {settingsNotice}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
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
            <div className="space-y-2 rounded-lg border border-border-strong p-2">
              <p className={subtle}>
                Run the Codex CLI’s built-in updater? This may download and replace the installed
                version.
              </p>
              <div className="flex gap-2">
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
      </dialog>
    </>
  )
}
