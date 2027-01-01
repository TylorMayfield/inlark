import { Button, Notice, Switch } from '@inlark/ui'
import { MusicNote } from '@inlark/ui/icons'
import { useId } from 'react'
import { SpotifyAccountSettings } from './SpotifyAccount'
import { useSpotify, useSpotifyInstalled, useSpotifyPlayer } from './runtime'

/** Spotify in Settings → Integrations, on systems where inlark can control it. */
export function SpotifySettings() {
  return useSpotify() ? <Section /> : null
}

function Section() {
  const id = useId()
  const { services, shown, setShown } = useSpotify()!
  const installed = useSpotifyInstalled()
  // Looks as soon as this is turned on, so macOS asks for permission here and not later.
  const { player } = useSpotifyPlayer()
  if (!installed.data || installed.data === 'unsupported') return null
  const missing = installed.data === 'missing'
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="overflow-hidden rounded-lg border border-border-strong bg-surface/40"
    >
      <header className="flex items-start gap-3 px-5 py-5">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-border-strong bg-raised text-secondary">
          <MusicNote size={18} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h3 id={`${id}-title`} className="text-[13px] font-semibold text-strong">
            Spotify player
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            {missing
              ? 'Install the Spotify app on this Mac to control it from inlark.'
              : 'See what’s playing in a notch at the top of the window, and point at it for the controls. The sound comes from the Spotify app.'}
          </p>
        </div>
        <Switch
          aria-label="Show the Spotify player"
          checked={shown}
          disabled={missing && !shown}
          onCheckedChange={setShown}
        />
      </header>
      {shown && player.data?.state === 'denied' && (
        <div className="border-t border-border px-5 py-4">
          <Notice>
            macOS isn’t letting inlark control Spotify. In System Settings, turn on Spotify under
            inlark.
          </Notice>
          <Button className="mt-3" onClick={() => void services.permissions().catch(() => {})}>
            Open System Settings
          </Button>
        </div>
      )}
      {shown && !missing && <SpotifyAccountSettings />}
    </section>
  )
}
