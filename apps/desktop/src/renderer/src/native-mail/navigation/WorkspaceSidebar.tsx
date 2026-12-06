import { Wordmark } from '@inlark/ui/components/wordmark'
import type { ComponentProps, ReactNode } from 'react'
import appIcon from '../../../../../resources/icon-mark.svg?no-inline'

/** Shared chrome for mail and settings; navigation and account actions stay with their owners. */
export function WorkspaceSidebar({ children, className = '', ...props }: ComponentProps<'aside'>) {
  return (
    <aside {...props} className={`flex min-h-0 min-w-0 flex-col overflow-auto px-2.5 ${className}`}>
      {children}
    </aside>
  )
}

export function SidebarBrand({ children }: { children?: ReactNode }) {
  return (
    <div className="mb-2 flex h-11 shrink-0 items-center gap-1.5 px-1">
      <img src={appIcon} alt="" className="size-5 shrink-0 light:brightness-0" />
      <div className="mr-auto min-w-0">
        <Wordmark className="h-3.5 w-auto text-strong" />
      </div>
      {children}
    </div>
  )
}

export function SidebarItem({ className = '', ...props }: ComponentProps<'button'>) {
  return (
    <button
      type="button"
      {...props}
      className={`flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-2 text-left text-xs text-muted hover:bg-hover hover:text-strong focus-visible:outline-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-40 aria-[current=page]:bg-selected aria-[current=page]:font-semibold aria-[current=page]:text-strong [&>svg]:shrink-0 ${className}`}
    />
  )
}

export function SidebarFooter({ children }: { children: ReactNode }) {
  return <div className="mt-auto border-t border-border-strong/60 py-2">{children}</div>
}
