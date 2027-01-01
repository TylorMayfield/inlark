import { Button, Notice } from '@inlark/ui'
import { Bookmark } from '@inlark/ui/icons'
import { useId, useState } from 'react'
import { raindropError } from './model'
import { RaindropTokenForm } from './RaindropConnect'
import { useRaindrop, useRaindropAccount, useShelf } from './runtime'

const tones = {
  ready: ['bg-success/10 text-success', 'bg-success'],
  problem: ['bg-danger/10 text-danger', 'bg-danger'],
  neutral: ['bg-raised text-muted', 'bg-faint'],
} as const

/** Raindrop in Settings → Integrations. */
export function RaindropSettings() {
  const id = useId()
  const { services, connected } = useRaindrop()
  const account = useRaindropAccount()
  // Loading the collections is also what shows whether the saved token still works.
  const shelf = useShelf(!!account.data)
  const [editing, setEditing] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [problem, setProblem] = useState('')
  const cause = account.error ?? (account.data ? shelf.error : null)
  const failure = cause && raindropError(cause)
  const [tone, label] = failure
    ? (['problem', failure.kind === 'signIn' ? 'Needs a new token' : 'Can’t connect'] as const)
    : account.isPending || (account.data && shelf.isPending)
      ? (['neutral', 'Checking…'] as const)
      : account.data
        ? (['ready', 'Connected'] as const)
        : (['neutral', 'Not connected'] as const)
  const [pill, dot] = tones[tone]
  const disconnect = async () => {
    setProblem('')
    try {
      await services.disconnect()
      setLeaving(false)
      connected(null)
    } catch (error) {
      setProblem(raindropError(error).message)
    }
  }
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="overflow-hidden rounded-lg border border-border-strong bg-surface/40"
    >
      <header className="flex items-start gap-3 px-5 pt-5 pb-4">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-border-strong bg-raised text-secondary">
          <Bookmark size={18} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h3 id={`${id}-title`} className="text-[13px] font-semibold text-strong">
            Raindrop
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Your Raindrop.io bookmarks in their own tab. Mail searches look there too, so their
            words are sent to Raindrop.
          </p>
        </div>
        <span
          role="status"
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${pill}`}
        >
          <span aria-hidden className={`size-1.5 rounded-full ${dot}`} />
          {label}
        </span>
      </header>
      <div className="border-t border-border px-5 py-4">
        {account.data && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <p className="min-w-0 flex-1 truncate text-xs font-medium text-strong">
              {leaving ? 'Disconnect? Your bookmarks stay in Raindrop.' : account.data.name}
            </p>
            {leaving ? (
              <div className="flex gap-2">
                <Button variant="ghost" onClick={() => setLeaving(false)}>
                  Cancel
                </Button>
                <Button variant="danger" autoFocus onClick={() => void disconnect()}>
                  Disconnect
                </Button>
              </div>
            ) : (
              !editing && (
                <div className="flex gap-2">
                  <Button variant="ghost" onClick={() => setLeaving(true)}>
                    Disconnect
                  </Button>
                  <Button onClick={() => setEditing(true)}>Replace token</Button>
                </div>
              )
            )}
          </div>
        )}
        {problem && <Notice className="mt-3">{problem}</Notice>}
        {failure && !editing && (
          <Notice
            className={account.data ? 'mt-3' : undefined}
            action={
              failure.kind === 'signIn'
                ? undefined
                : {
                    label: 'Try again',
                    run: () => void (account.error ? account.refetch() : shelf.refetch()),
                  }
            }
          >
            {failure.message}
          </Notice>
        )}
        {!account.data && !account.isPending && !editing && (
          <Button
            variant="primary"
            className={failure ? 'mt-3' : undefined}
            onClick={() => setEditing(true)}
          >
            Add token
          </Button>
        )}
        {editing && (
          <RaindropTokenForm
            className={account.data ? 'mt-4' : ''}
            cancel={() => setEditing(false)}
          />
        )}
      </div>
    </section>
  )
}
