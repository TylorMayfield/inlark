import { Tooltip } from '@base-ui/react/tooltip'
import { Spinner } from '@inlark/ui'
import { Check, MailMinus } from '@inlark/ui/icons'
import type { UnsubscribeTarget } from '../unsubscribe'
import { useUnsubscribe } from '../use-unsubscribe'

export function RowUnsubscribeButton({
  disabled,
  ...target
}: UnsubscribeTarget & { disabled?: boolean }) {
  const { state, request } = useUnsubscribe(target)
  const pending = state === 'pending'
  const accepted = state === 'accepted'
  const label = pending ? 'Unsubscribing…' : accepted ? 'Request sent' : 'Unsubscribe'
  const hint = pending
    ? `Unsubscribing from ${target.sender || target.host}`
    : accepted
      ? 'The mailing list accepted your unsubscribe request'
      : state === 'error'
        ? 'Couldn’t unsubscribe. Click to try again.'
        : `Unsubscribe from ${target.sender || target.host} · ${target.host}`

  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        delay={600}
        render={
          <button
            type="button"
            data-mail-action="unsubscribe"
            aria-label={hint}
            aria-busy={pending || undefined}
            aria-disabled={disabled || pending || accepted || undefined}
            className={
              'native-mail-unsubscribe flex h-7 w-30 shrink-0 items-center justify-center gap-1.5 rounded px-2 text-[11px] font-medium text-secondary hover:bg-hover hover:text-strong focus-visible:outline-2 aria-disabled:cursor-default ' +
              (accepted ? 'text-success' : '')
            }
            onClick={(event) => {
              event.stopPropagation()
              if (!disabled && !pending && !accepted) void request()
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
            }}
          />
        }
      >
        {pending ? (
          <Spinner size={13} />
        ) : accepted ? (
          <Check size={13} aria-hidden />
        ) : (
          <MailMinus size={13} aria-hidden />
        )}
        <span className="native-mail-unsubscribe-label">{label}</span>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner sideOffset={7}>
          <Tooltip.Popup className="tooltip z-200 max-w-80 rounded-md border border-border-strong bg-raised px-2.25 py-1.5 text-[11px] shadow-popup">
            {hint}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}
