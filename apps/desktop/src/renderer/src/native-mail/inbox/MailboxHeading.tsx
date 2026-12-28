import { Dropdown, IconButton, MenuItem } from '@inlark/ui'
import { MoreHorizontal } from '@inlark/ui/icons'

export type MailboxView = {
  id: string
  name: string
  count: number
  choose: () => void
  /** Kept in the menu until it is showing. */
  secondary?: boolean
  /** Shown beside the name, such as how many results it has. */
  total?: string
}

/** A mailbox's name and account, with its main views beside it and the rest in a menu. */
export function MailboxHeading({
  title,
  account,
  views,
  active,
  disabled,
  selectAll,
  label = 'Inbox view',
}: {
  title: string
  account?: string
  views: MailboxView[]
  active: string
  disabled?: boolean
  selectAll?: () => void
  /** What the views choose between. */
  label?: string
}) {
  const shown = views.filter((view) => !view.secondary || view.id === active)
  const more = views.filter((view) => !shown.includes(view))
  const waiting = more.reduce((total, view) => total + view.count, 0)
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-3 px-5 pt-5 pb-4 @max-[560px]:gap-x-2 @max-[560px]:px-4 @max-[560px]:pt-2 @max-[560px]:pb-2">
      <div className="mr-auto min-w-0">
        <h2 className="truncate text-[28px] leading-tight font-semibold tracking-tight text-strong @max-[560px]:text-[17px]">
          {title}
        </h2>
        {account && (
          <p className="mt-1 truncate text-[13px] text-muted @max-[560px]:mt-0 @max-[560px]:text-[11px]">
            {account}
          </p>
        )}
      </div>
      <div className="flex items-center gap-1">
        {shown.length > 0 && (
          <div role="group" aria-label={label} className="flex items-center gap-0.5">
            {shown.map((view) => (
              <button
                key={view.id}
                type="button"
                aria-pressed={view.id === active}
                disabled={disabled}
                onClick={view.choose}
                className="rounded-lg px-3 py-1.5 text-[13px] @max-[560px]:px-2.5 @max-[560px]:py-1 @max-[560px]:text-[12px] text-muted hover:text-strong focus-visible:outline-2 disabled:opacity-40 aria-pressed:bg-raised aria-pressed:text-strong"
              >
                {view.name}
                {view.total && <span className="ml-1.5 tabular-nums text-muted">{view.total}</span>}
              </button>
            ))}
          </div>
        )}
        {(more.length > 0 || selectAll) && (
          <Dropdown
            trigger={
              <IconButton
                label={waiting ? `More views, ${waiting} waiting` : 'More views'}
                className="top-bar-button relative"
              >
                <MoreHorizontal size={18} aria-hidden />
                {waiting > 0 && (
                  <span className="absolute top-1 right-1 size-1.5 rounded-full bg-primary" />
                )}
              </IconButton>
            }
          >
            {more.map((view) => (
              <MenuItem key={view.id} disabled={disabled} onClick={view.choose}>
                <span className="flex-1">{view.name}</span>
                {view.count > 0 && (
                  <span className="text-[11px] tabular-nums text-muted">{view.count}</span>
                )}
              </MenuItem>
            ))}
            {more.length > 0 && selectAll && (
              <div role="separator" className="my-1 h-px bg-border" />
            )}
            {selectAll && <MenuItem onClick={selectAll}>Select all shown</MenuItem>}
          </Dropdown>
        )}
      </div>
    </header>
  )
}
