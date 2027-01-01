import { Button } from '@inlark/ui'
import { ExternalLink, LockKeyhole } from '@inlark/ui/icons'
import { useId, useState } from 'react'
import { copyContextText } from '../ContextMenus'
import { input, label } from '../native-mail/controls'
import { useSpotifyAccount, useSpotifySignIn } from './library'
import { spotifyProblem } from './model'
import { useSpotifyContext } from './runtime'

const dashboard = 'https://developer.spotify.com/dashboard'
/** Spotify wants a port here but takes any, as long as the rest matches. */
const redirect = 'http://127.0.0.1:8899/spotify'

/** The Spotify sign-in that searching and the library need. Controlling the player doesn't. */
export function SpotifyAccountSettings() {
  const account = useSpotifyAccount()
  const { connect, disconnect, cancel, problem } = useSpotifySignIn()
  const trouble =
    problem ||
    (account.error
      ? spotifyProblem(account.error).message
      : disconnect.error
        ? spotifyProblem(disconnect.error).message
        : '')
  if (account.isPending) return null
  const connected = account.data === 'connected'
  return (
    <div className="border-t border-border px-5 py-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-strong">Search, playlists and podcasts</p>
          <p role="status" className="mt-0.5 text-[11px] leading-relaxed text-muted">
            {connect.isPending
              ? 'Finish signing in to Spotify in your browser.'
              : connected
                ? 'Connected. Use the search button in the notch to pick something.'
                : account.data === 'expired'
                  ? 'Your Spotify sign-in has ended. Spotify asks for a new one every six months.'
                  : 'Connect your Spotify account to pick something new from the notch.'}
          </p>
        </div>
        {connect.isPending ? (
          <Button onClick={cancel}>Cancel</Button>
        ) : (
          (connected || account.data === 'expired') && (
            <div className="flex gap-2">
              <Button
                variant="ghost"
                disabled={disconnect.isPending}
                onClick={() => disconnect.mutate()}
              >
                Disconnect
              </Button>
              {!connected && (
                <Button variant="primary" onClick={() => connect.mutate(undefined)}>
                  Connect again
                </Button>
              )}
            </div>
          )
        )}
      </div>
      {trouble && (
        <p role="alert" className="mt-3 text-xs text-danger">
          {trouble}
        </p>
      )}
      {account.data === 'none' && !connect.isPending && (
        <ConnectForm connect={(clientId) => connect.mutate(clientId)} />
      )}
    </div>
  )
}

function ConnectForm({ connect }: { connect: (clientId: string) => void }) {
  const id = useId()
  const { services } = useSpotifyContext()
  const [clientId, setClientId] = useState('')
  const [copied, setCopied] = useState(false)
  return (
    <form
      aria-label="Connect Spotify"
      className="mt-4 grid gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        connect(clientId)
      }}
    >
      <ol className="grid list-decimal gap-1.5 pl-4 text-xs leading-relaxed text-secondary">
        <li>
          In{' '}
          <button
            type="button"
            className="inline-flex items-center gap-1 font-medium text-strong underline underline-offset-2"
            onClick={() => void services.open(dashboard).catch(() => {})}
          >
            Spotify’s dashboard <ExternalLink size={11} aria-hidden />
          </button>
          , choose Create app. This needs Spotify Premium.
        </li>
        <li>
          Use this as the redirect URI:{' '}
          <code className="text-[11px] text-strong select-text">{redirect}</code>{' '}
          <button
            type="button"
            className="font-medium text-strong underline underline-offset-2"
            onClick={() => {
              copyContextText(redirect)
              setCopied(true)
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        </li>
        <li>Save the app, then copy its client ID here.</li>
      </ol>
      <label className={label} htmlFor={`${id}-client`}>
        Client ID
        <input
          id={`${id}-client`}
          className={input}
          value={clientId}
          onChange={(event) => setClientId(event.currentTarget.value)}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          required
        />
      </label>
      <div>
        <Button type="submit" variant="primary">
          Connect
        </Button>
      </div>
      <p className="flex items-center gap-1.5 text-[11px] text-muted">
        <LockKeyhole size={12} aria-hidden /> Saved in your system’s credential store and only sent
        to Spotify.
      </p>
    </form>
  )
}
