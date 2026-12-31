import { Button, Checkbox, Modal, Notice, Spinner } from '@inlark/ui'
import { Archive } from '@inlark/ui/icons'
import { useRef, useState, type ReactNode } from 'react'
import { emails, openedNote, unsubscribeHosts, type FilledSender } from './senders'
import { useSenderScan, type Senders } from './useSenders'

function Choice({
  label,
  note,
  checked,
  change,
  disabled,
}: {
  label: string
  note: ReactNode
  checked: boolean
  change: (checked: boolean) => void
  disabled?: boolean
}) {
  return (
    <label className="flex gap-3 px-3.5 py-3 has-[[data-disabled]]:opacity-60">
      <Checkbox
        aria-label={label}
        className="mt-0.5"
        checked={checked}
        disabled={disabled}
        onCheckedChange={change}
      />
      <span className="min-w-0">
        <span className="block text-[13px] text-foreground">{label}</span>
        <span className="mt-0.5 block text-xs text-muted [overflow-wrap:anywhere]">{note}</span>
      </span>
    </label>
  )
}

/** Says exactly what clearing a sender out will do, before any of it happens. */
export function ClearSenderDialog({
  sender: { address, name },
  known,
  senders,
  close,
}: {
  sender: { address: string; name: string }
  /** The sender's mail, when it has been counted already. */
  known?: FilledSender
  senders: Senders
  close: () => void
}) {
  const scan = useSenderScan(senders, address, !known)
  const failure: unknown = scan.error
  const submit = useRef<HTMLButtonElement>(null)
  const [unsubscribe, setUnsubscribe] = useState(true)
  const [keepOut, setKeepOut] = useState(true)
  const found =
    known ??
    (scan.data && !scan.isFetching
      ? (scan.data.senders[0] ?? {
          address,
          name,
          total: 0,
          unread: 0,
          latestAt: 0,
          mail: [],
        })
      : undefined)
  const hosts = found ? unsubscribeHosts(found) : []
  const canLeave = hosts.length > 0
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
      title={`Clear out ${name}`}
      description={name === address ? undefined : address}
      className="w-[min(440px,_calc(100vw_-_40px))]"
      initialFocus={submit}
    >
      {failure && !known ? (
        <Notice action={{ label: 'Try again', run: () => void scan.refetch() }}>
          {typeof failure === 'string' ? failure : 'Couldn’t check how much mail they sent you.'}
        </Notice>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (!found?.mail.length) return
            void senders.clear(found, { unsubscribe: unsubscribe && canLeave, keepOut })
            close()
          }}
        >
          <div className="divide-y divide-border rounded-lg border border-border">
            <div className="flex gap-3 px-3.5 py-3">
              <span className="mt-0.5 grid size-3.75 shrink-0 place-items-center text-muted">
                {found ? <Archive size={15} aria-hidden /> : <Spinner size={14} />}
              </span>
              <div className="min-w-0" role="status">
                <p className="text-[13px] text-foreground">
                  {!found
                    ? 'Counting their emails…'
                    : found.total
                      ? `Archive ${emails(found.total)}`
                      : 'Nothing from them is in your inbox'}
                </p>
                <p className="mt-0.5 text-xs text-muted">
                  {found &&
                    found.total > 0 &&
                    `${openedNote(found)}. `.replace(/^./, (first) => first.toUpperCase())}
                  Starred ones stay. The rest is kept in All Mail.
                </p>
              </div>
            </div>
            <Choice
              label="Unsubscribe"
              note={
                !found
                  ? 'Asks the sender to stop.'
                  : canLeave
                    ? `Sends a request to ${hosts.join(' and ')}. This can’t be undone.`
                    : 'This sender doesn’t offer it in one click.'
              }
              checked={unsubscribe && (!found || canLeave)}
              disabled={!canLeave}
              change={setUnsubscribe}
            />
            <Choice
              label="Keep new mail out of the inbox"
              note="Archived as it arrives, while inlark is open."
              checked={keepOut}
              change={setKeepOut}
            />
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <Button onClick={close}>Cancel</Button>
            {/* Stays focusable while counting, so Enter works from the moment it opens. */}
            <Button
              ref={submit}
              type="submit"
              variant="primary"
              aria-disabled={!found?.mail.length}
            >
              Clear out
            </Button>
          </div>
        </form>
      )}
    </Modal>
  )
}
