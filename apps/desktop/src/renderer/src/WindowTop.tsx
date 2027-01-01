import { useLayoutEffect, type CSSProperties, type ReactNode } from 'react'
import { Notch } from './notch/Notch'

const height = '28px'

/**
 * On a Mac the page runs up under the window's own buttons. This draws the title bar there, which
 * moves the window, and starts everything else below it.
 */
export function WindowTop({ notch = true, children }: { notch?: boolean; children: ReactNode }) {
  useLayoutEffect(() => {
    // Dialogs open outside this component, so they learn about the title bar from the page.
    const page = document.documentElement.style
    page.setProperty('--window-top', height)
    page.setProperty('--titlebar-height', height)
    return () => {
      page.removeProperty('--window-top')
      page.removeProperty('--titlebar-height')
    }
  }, [])
  return (
    <>
      <div data-tauri-drag-region style={{ height }} className="flex-none bg-sidebar" />
      {notch && <Notch />}
      <div
        className="min-h-0 flex-1"
        // Already below the title bar, so nothing in here leaves room for it again.
        style={{ '--titlebar-height': '0px' } as CSSProperties}
      >
        {children}
      </div>
    </>
  )
}
