import { Button } from '@inlark/ui'
import { ExternalLink, LockKeyhole, Ticket } from '@inlark/ui/icons'
import { useState } from 'react'
import { input, label } from '../native-mail/controls'
import type { JiraAccount } from './contracts'
import { jiraError } from './model'
import { useJira } from './runtime'

const tokenPage = 'https://id.atlassian.com/manage-profile/security/api-tokens'

/** The token goes once to the native credential store and is never read back. */
export function JiraConnect({ previous, cancel }: { previous?: JiraAccount; cancel?: () => void }) {
  const { services, signedIn } = useJira()
  const [site, setSite] = useState(previous?.site ?? '')
  const [email, setEmail] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  async function connect() {
    setBusy(true)
    setProblem('')
    try {
      signedIn(await services.connect(site, email, token))
      cancel?.()
    } catch (cause) {
      setProblem(jiraError(cause).message)
      setBusy(false)
    }
  }
  return (
    <div className="jira-connect">
      <form
        aria-label="Connect Jira"
        onSubmit={(event) => {
          event.preventDefault()
          if (!busy) void connect()
        }}
      >
        <Ticket size={26} strokeWidth={1.4} className="text-muted" aria-hidden />
        <div>
          <h2>{previous ? 'Reconnect Jira' : 'Connect Jira'}</h2>
          <p>
            {previous
              ? 'Your sign-in stopped working. API tokens expire after a year at most.'
              : 'See the tickets that involve you, and answer them without leaving inlark.'}
          </p>
        </div>
        <label className={label}>
          Jira address
          <input
            className={input}
            value={site}
            onChange={(event) => setSite(event.currentTarget.value)}
            placeholder="your-team.atlassian.net"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            autoFocus={!previous}
            required
            disabled={busy}
          />
        </label>
        <label className={label}>
          Email
          <input
            className={input}
            type="email"
            value={email}
            onChange={(event) => setEmail(event.currentTarget.value)}
            autoComplete="email"
            autoFocus={!!previous}
            required
            disabled={busy}
          />
        </label>
        <div className={label}>
          <span className="flex items-baseline justify-between gap-3">
            <label htmlFor="jira-token">API token</label>
            <button
              type="button"
              className="jira-text-button"
              onClick={() => void services.open(tokenPage).catch(() => undefined)}
            >
              Create a token <ExternalLink size={11} aria-hidden />
            </button>
          </span>
          <input
            id="jira-token"
            className={input}
            type="password"
            value={token}
            onChange={(event) => setToken(event.currentTarget.value)}
            autoComplete="off"
            spellCheck={false}
            required
            disabled={busy}
          />
        </div>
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
        </div>
        <p className="jira-connect-note">
          <LockKeyhole size={12} aria-hidden /> Saved in your system’s credential store and only
          sent to Atlassian.
        </p>
      </form>
    </div>
  )
}
