import { Button, IconButton, Notice, Spinner } from '@inlark/ui'
import { ChevronRight, RefreshCw, X } from '@inlark/ui/icons'
import { useState, type ReactNode } from 'react'
import { ScreenHeader } from '../../ScreenHeader'
import { AccountBadge } from '../accounts/AccountBadge'
import { useNativeMailCache } from '../runtime'
import { ClearSenderDialog } from './ClearSenderDialog'
import { emails, openedNote, type FilledSender } from './senders'
import { useSenderScan, type Clearing, type Senders } from './useSenders'

const row =
  'flex min-h-13 items-center gap-4 border-b border-border/60 px-5 py-2 last:border-b-0 hover:bg-hover'

function SenderRow({
  sender,
  clearing,
  open,
  undo,
}: {
  sender: FilledSender
  clearing?: Clearing
  open: () => void
  undo?: () => void
}) {
  const settled = clearing?.state === 'success'
  return (
    <li className={row}>
      <div className="min-w-0 flex-1">
        <p
          className={`flex min-w-0 items-center gap-2 text-[13px] ${settled ? 'text-muted' : 'text-foreground'}`}
        >
          <span className="truncate" title={sender.address}>
            {sender.name}
          </span>
          {sender.mail.map(({ accountId }) => (
            <AccountBadge key={accountId} accountId={accountId} />
          ))}
        </p>
        <p
          role={clearing ? 'status' : undefined}
          className={`mt-0.5 truncate text-xs ${clearing?.state === 'error' ? 'text-danger' : 'text-muted'}`}
          title={clearing?.text}
        >
          {clearing ? clearing.text : `${emails(sender.total)}, ${openedNote(sender)}`}
        </p>
      </div>
      {clearing?.state === 'pending' ? (
        <Spinner size={14} />
      ) : settled ? (
        undo && (
          <Button
            size="small"
            variant="ghost"
            aria-label={`Undo clearing out ${sender.name}`}
            onClick={undo}
          >
            Undo
          </Button>
        )
      ) : (
        <Button size="small" aria-label={`Clear out ${sender.name}`} onClick={open}>
          Clear out
        </Button>
      )}
    </li>
  )
}

/** Who fills the inbox, most mail first, with one way to deal with each. */
export function SendersView({
  senders,
  close,
  views,
}: {
  senders: Senders
  close: () => void
  /** The contacts directory's view switch, placed under the header. */
  views?: ReactNode
}) {
  const { activity } = useNativeMailCache()
  const scan = useSenderScan(senders)
  const failure: unknown = scan.error
  const [chosen, setChosen] = useState<FilledSender>()
  const [showKeptOut, setShowKeptOut] = useState(false)
  const [problem, setProblem] = useState('')
  const found = scan.data?.senders ?? []
  const keptOut = [
    ...new Set([...senders.keptOut.values()].flat().map(({ sender }) => sender)),
  ].sort()
  return (
    <section
      aria-label="Senders"
      className="flex min-h-0 flex-1 flex-col overflow-auto"
      aria-busy={scan.isFetching}
    >
      <ScreenHeader
        title="Senders"
        subtitle="Who fills your inbox, without the people who write to you."
        className="items-center"
        bordered={!views}
      >
        <IconButton
          label="Count again"
          aria-disabled={scan.isFetching || undefined}
          onClick={() => {
            if (!scan.isFetching) void scan.refetch()
          }}
        >
          <RefreshCw
            size={15}
            aria-hidden
            className={scan.isFetching ? 'motion-safe:animate-spin' : undefined}
          />
        </IconButton>
        <IconButton label="Close contacts" onClick={close}>
          <X size={16} aria-hidden />
        </IconButton>
      </ScreenHeader>
      {views}
      {problem && (
        <Notice layout="bar" onDismiss={() => setProblem('')}>
          {problem}
        </Notice>
      )}
      {(failure || scan.data?.incomplete) && !scan.isFetching && (
        <Notice layout="bar" action={{ label: 'Try again', run: () => void scan.refetch() }}>
          {scan.data
            ? 'One of your accounts couldn’t be counted.'
            : typeof failure === 'string'
              ? failure
              : 'Couldn’t count your inbox.'}
        </Notice>
      )}
      {!found.length && !failure && (
        <p role="status" className="flex items-center gap-2 px-5 py-8 text-[13px] text-muted">
          {scan.data ? (
            'Nobody is filling your inbox.'
          ) : (
            <>
              <Spinner size={14} /> Counting your inbox…
            </>
          )}
        </p>
      )}
      <ul>
        {found.map((sender) => {
          const last = senders.cleared.get(sender.address)
          // A newer count speaks for itself.
          const clearing =
            last && last.state !== 'undone' && last.at >= scan.dataUpdatedAt ? last : undefined
          return (
            <SenderRow
              key={sender.address}
              sender={sender}
              clearing={clearing}
              open={() => setChosen(sender)}
              undo={
                clearing &&
                activity.getSnapshot().some(({ id, undo }) => id === clearing.activityId && undo)
                  ? () => activity.takeUndo(clearing.activityId)?.()
                  : undefined
              }
            />
          )
        })}
      </ul>
      {keptOut.length > 0 && (
        <div className="mt-auto border-t border-border-strong">
          <button
            type="button"
            aria-expanded={showKeptOut}
            className="flex w-full items-center gap-2 px-5 py-3 text-left text-xs text-muted hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2"
            onClick={() => setShowKeptOut((shown) => !shown)}
          >
            <ChevronRight
              size={12}
              aria-hidden
              className={'transition-transform ' + (showKeptOut ? 'rotate-90' : '')}
            />
            {keptOut.length} kept out of your inbox
          </button>
          {showKeptOut && (
            <ul className="border-t border-border/60">
              {keptOut.map((address) => (
                <li key={address} className={row}>
                  <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">
                    {address}
                  </span>
                  <Button
                    size="small"
                    variant="ghost"
                    aria-label={`Let ${address} back in`}
                    onClick={() =>
                      void senders
                        .letIn(address)
                        .then(() => setProblem(''))
                        .catch((cause: unknown) =>
                          setProblem(
                            typeof cause === 'string' ? cause : `Couldn’t let ${address} back in.`,
                          ),
                        )
                    }
                  >
                    Let back in
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {chosen && (
        <ClearSenderDialog
          sender={chosen}
          known={chosen}
          senders={senders}
          close={() => setChosen(undefined)}
        />
      )}
    </section>
  )
}
