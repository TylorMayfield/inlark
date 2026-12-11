import { cn } from '@inlark/ui'
import type { ReactNode } from 'react'

/**
 * The title bar shared by the app's screens: a title with an optional count and
 * subtitle, followed by the screen's own actions. In the notched style the title
 * sits in a tab cut into the corner of the card (see inbox-notch.css).
 */
export function ScreenHeader({
  title,
  count,
  subtitle,
  bordered = true,
  className,
  children,
}: {
  title: ReactNode
  count?: number
  subtitle?: ReactNode
  /** Draw a rule under the header. Off when tabs or a toolbar follow directly. */
  bordered?: boolean
  className?: string
  /** The screen's actions, placed after the title. */
  children?: ReactNode
}) {
  return (
    <header
      className={cn(
        'screen-header flex min-w-0 shrink-0 items-start gap-3 px-5 py-4',
        bordered && 'border-b border-border-strong',
        className,
      )}
    >
      <div className="notch-tab mr-auto min-w-0">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="truncate text-lg font-semibold">{title}</h2>
          {count != null && (
            <span className="shrink-0 rounded-full bg-raised px-2 py-0.5 text-[10px] tabular-nums text-muted">
              {count.toLocaleString()}
            </span>
          )}
        </div>
        {subtitle && <p className="mt-1 text-xs text-muted">{subtitle}</p>}
      </div>
      {children}
    </header>
  )
}
