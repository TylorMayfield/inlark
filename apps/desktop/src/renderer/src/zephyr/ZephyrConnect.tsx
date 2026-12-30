import { Button, Modal } from '@inlark/ui'
import { ExternalLink, LockKeyhole, TestTube } from '@inlark/ui/icons'
import { useState, type ReactNode } from 'react'
import type { JiraAccount } from '../jira/contracts'
import { jiraError } from '../jira/model'
import { input, label } from '../native-mail/controls'
import { useZephyr } from './runtime'

const help =
  'https://support.smartbear.com/zephyr/docs/en/rest-api/api-access-tokens-management.html'

/** The key goes once to the native credential store and is never read back. */
export function ZephyrKeyForm({
  account,
  cancel,
  className,
  children,
}: {
  account: JiraAccount
  /** Also called once connected. */
  cancel?: () => void
  className?: string
  children?: ReactNode
}) {
  const { services, connected } = useZephyr()
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const open = (url: string) =>
    void services.open(url).catch(() => setProblem('Could not open this in your browser.'))
  async function connect() {
    setBusy(true)
    setProblem('')
    try {
      connected(await services.connect(key))
      cancel?.()
    } catch (cause) {
      setProblem(jiraError(cause).message)
      setBusy(false)
    }
  }
  return (
    <form
      aria-label="Connect Zephyr"
      className={className}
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
      <ol className="zephyr-how">
        <li>
          Open{' '}
          <button
            type="button"
            className="jira-text-button"
            onClick={() => open(`https://${account.site}`)}
          >
            {account.site} <ExternalLink size={11} aria-hidden />
          </button>
        </li>
        <li>
          Click your profile picture, then <strong>Zephyr API keys</strong>
        </li>
        <li>Create a key, copy it, and paste it here</li>
      </ol>
      <label className={label}>
        Zephyr key
        <input
          className={input}
          type="password"
          value={key}
          onChange={(event) => setKey(event.currentTarget.value)}
          autoComplete="off"
          spellCheck={false}
          autoFocus
          required
          disabled={busy}
        />
      </label>
      {problem && (
        <p role="alert" className="jira-problem">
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
        <span className="flex-1" />
        <button type="button" className="jira-text-button" onClick={() => open(help)}>
          Can’t find it?
        </button>
      </div>
      <p className="jira-connect-note">
        <LockKeyhole size={12} aria-hidden /> Saved in your system’s credential store and only sent
        to Zephyr.
      </p>
    </form>
  )
}

/** Fills the Zephyr tab until a key is added. */
export function ZephyrConnect({
  account,
  reason,
  cancel,
}: {
  account: JiraAccount
  /** Why a new key is needed, when there was one before. */
  reason?: string
  cancel?: () => void
}) {
  return (
    <div className="jira-connect">
      <ZephyrKeyForm account={account} cancel={cancel}>
        <TestTube size={26} strokeWidth={1.4} className="text-muted" aria-hidden />
        <div>
          <h2>{reason ? 'Add a new Zephyr key' : 'Connect Zephyr'}</h2>
          <p>
            {reason ?? 'Run the tests assigned to you and record results without leaving inlark.'}
          </p>
        </div>
      </ZephyrKeyForm>
    </div>
  )
}

export function ZephyrDisconnect({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { services, connected } = useZephyr()
  const [problem, setProblem] = useState('')
  async function disconnect() {
    try {
      await services.disconnect()
      onOpenChange(false)
      connected(null)
    } catch (cause) {
      setProblem(jiraError(cause).message)
    }
  }
  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        setProblem('')
      }}
      title="Disconnect Zephyr?"
      description="inlark forgets your Zephyr key and the tests saved on this computer. Jira stays connected, and nothing changes in Zephyr."
    >
      {problem && (
        <p role="alert" className="mb-3 text-xs text-danger">
          {problem}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <Button variant="danger" onClick={() => void disconnect()}>
          Disconnect
        </Button>
      </div>
    </Modal>
  )
}
