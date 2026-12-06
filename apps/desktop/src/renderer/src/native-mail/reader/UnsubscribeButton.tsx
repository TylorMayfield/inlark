import { button } from '../controls'
import { useUnsubscribe } from '../use-unsubscribe'

export function UnsubscribeButton({
  accountId,
  emailId,
  host,
}: {
  accountId: string
  emailId: string
  host: string
}) {
  const { state, request } = useUnsubscribe({ accountId, emailId, host })
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-border-strong px-2.5 py-2">
      <span className="min-w-0 flex-1 break-all text-xs text-muted">Mailing list · {host}</span>
      <button
        type="button"
        className={button + ' text-xs'}
        disabled={state === 'pending' || state === 'accepted'}
        onClick={() => void request()}
      >
        {state === 'pending'
          ? 'Unsubscribing…'
          : state === 'accepted'
            ? 'Request accepted'
            : 'Unsubscribe'}
      </button>
      {state === 'error' && (
        <p role="alert" className="basis-full text-xs text-muted">
          The mailing list didn’t confirm your request. Try Unsubscribe again.
        </p>
      )}
      {state === 'accepted' && (
        <p role="status" className="basis-full text-xs text-muted">
          The mailing list accepted your unsubscribe request.
        </p>
      )}
    </div>
  )
}
