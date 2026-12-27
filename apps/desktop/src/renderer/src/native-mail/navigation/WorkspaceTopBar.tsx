import { IconButton } from '@inlark/ui'
import { PanelLeftOpen } from '@inlark/ui/icons'
import type { ReactNode, RefObject } from 'react'

const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘\\' : 'Ctrl \\'

/** The slim row above every screen: the way back to the sidebar, then the screen's own tools. */
export function WorkspaceTopBar({
  trigger,
  open,
  openSidebar,
  children,
}: {
  trigger: RefObject<HTMLButtonElement | null>
  open: boolean
  /** Absent while the sidebar is kept open beside the screen. */
  openSidebar?: () => void
  children?: ReactNode
}) {
  return (
    <div className="@container relative z-20 flex h-12 shrink-0 items-center gap-1.5 px-3">
      {openSidebar && (
        <IconButton
          ref={trigger}
          label={`Show sidebar (${shortcut})`}
          aria-expanded={open}
          aria-controls="workspace-sidebar"
          className="top-bar-button"
          onClick={openSidebar}
        >
          <PanelLeftOpen size={18} aria-hidden />
        </IconButton>
      )}
      <div className="flex-1" />
      {children}
    </div>
  )
}
