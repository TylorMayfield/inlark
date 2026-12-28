import * as React from 'react'
import { AlertCircle, Check, Info, X, type IconComponent } from '../icons'
import { cn } from '../lib/utils'
import { splitNotice } from '../lib/notice-text'

export type NoticeTone = 'error' | 'warning' | 'info' | 'success'
export interface NoticeAction {
  label: string
  run: () => void
  disabled?: boolean
}

const icons: Record<NoticeTone, IconComponent> = {
  error: AlertCircle,
  warning: AlertCircle,
  info: Info,
  success: Check,
}
const iconColors: Record<NoticeTone, string> = {
  error: 'text-danger',
  warning: 'text-star',
  info: 'text-muted',
  success: 'text-success',
}
const surfaces: Record<NoticeTone, string> = {
  error: 'border-danger/30 bg-danger/7',
  warning: 'border-star/28 bg-star/7',
  info: 'border-border-strong bg-[color-mix(in_srgb,_var(--hover)_55%,_transparent)]',
  success: 'border-success/28 bg-success/7',
}
const layouts = {
  /** Beside the thing it is about, such as a form or a section. */
  box: 'items-start gap-2.5 rounded-lg border border-solid px-3 py-2.5',
  /** Across the top of a screen or a pane, when it is about everything below. */
  bar: 'items-start gap-2.5 border-0 border-b border-solid px-5 py-2.5',
  /** In place of content that couldn’t be shown. */
  page: 'flex-col items-center justify-center gap-3 px-6 py-12 text-center',
}

/**
 * How inlark says that something went wrong or needs attention. The color marks how serious it is,
 * and the text stays readable: what happened first, then what to do, then the button that does it.
 */
export function Notice({
  tone = 'error',
  layout = 'box',
  icon,
  title,
  children,
  action,
  actions,
  onDismiss,
  role = tone === 'error' ? 'alert' : 'status',
  className,
}: {
  tone?: NoticeTone
  layout?: keyof typeof layouts
  icon?: IconComponent
  /** What happened. Without it, the first sentence of a plain-text message is used. */
  title?: React.ReactNode
  children?: React.ReactNode
  /** The way out, such as Try again. */
  action?: NoticeAction
  /** Custom controls, when one button isn’t enough. */
  actions?: React.ReactNode
  onDismiss?: () => void
  /** `null` leaves out the live region, for notes that are part of the page from the start. */
  role?: 'alert' | 'status' | 'note' | null
  className?: string
}) {
  const Icon = icon ?? icons[tone]
  const text = title === undefined && typeof children === 'string' ? splitNotice(children) : null
  const heading = text ? text.title : title
  const detail = text ? text.detail : children
  const page = layout === 'page'
  return (
    <div
      role={role ?? undefined}
      className={cn(
        'notice flex min-w-0 text-[12px] leading-[1.6]',
        layouts[layout],
        !page && surfaces[tone],
        className,
      )}
    >
      <Icon
        size={page ? 20 : 15}
        className={cn('shrink-0', !page && 'mt-[2px]', iconColors[tone])}
        aria-hidden
      />
      <div
        className={cn(
          'flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2',
          page && 'flex-none flex-col gap-y-4',
        )}
      >
        <div
          className={cn(
            'min-w-0 text-secondary [overflow-wrap:anywhere] [&_p]:m-0',
            page ? 'max-w-90' : 'flex-[1_1_180px]',
          )}
        >
          {heading && (
            <strong className={cn('block font-medium text-strong', page && 'text-[13px]')}>
              {heading}
            </strong>
          )}
          {/* The space keeps the sentences apart for screen readers and when copied. */}
          {heading && detail ? ' ' : null}
          {detail}
        </div>
        {(action || actions) && (
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {action && (
              <button
                type="button"
                className="notice-action min-h-6.5 rounded-md border border-solid border-border-strong bg-surface px-2.25 py-[3px] text-[11px] font-medium text-foreground hover:bg-hover disabled:cursor-default disabled:opacity-40"
                disabled={action.disabled}
                onClick={action.run}
              >
                {action.label}
              </button>
            )}
            {actions}
          </div>
        )}
      </div>
      {onDismiss && (
        <button
          type="button"
          aria-label="Dismiss"
          className="grid size-6 shrink-0 place-items-center rounded-sm text-muted hover:bg-hover hover:text-foreground"
          onClick={onDismiss}
        >
          <X size={13} aria-hidden />
        </button>
      )}
    </div>
  )
}
