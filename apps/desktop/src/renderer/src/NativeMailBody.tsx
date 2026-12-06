import { invoke } from '@tauri-apps/api/core'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { prepareNativeMailHtml } from './native-mail-html'
import { useDocumentContextMenu } from './ContextMenus'
import { useResolvedTheme } from './theme'
import { useRemoteImagesAllowed } from './native-mail/settings/remote-images'
import { observeEmailFrameSize } from './email-frame-sizing'

export function NativeMailBody({ html, text }: { html?: string | null; text: string }) {
  const [plain, setPlain] = useState(false)
  const [frameError, setFrameError] = useState(false)
  const [linkError, setLinkError] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null)
  const theme = useResolvedTheme()
  const allowRemoteImages = useRemoteImagesAllowed()
  const showContextMenu = useDocumentContextMenu()
  const contextMenuHandler = useRef(showContextMenu)
  contextMenuHandler.current = showContextMenu
  const body = useMemo(() => {
    if (!html) return null
    try {
      return prepareNativeMailHtml(html, theme === 'dark', allowRemoteImages)
    } catch {
      // A malformed or unsupported message should never take down the reading pane.
      return null
    }
  }, [html, theme, allowRemoteImages])

  useLayoutEffect(() => {
    if (!body || plain || frameError) return
    const element = frame.current
    const doc = element?.contentDocument
    if (!element || !doc) {
      setFrameError(true)
      return
    }
    let stopSizing: (() => void) | undefined
    const click = (event: MouseEvent) => {
      const target = event.target as Element | null
      const link = target?.closest?.('a[data-mail-link]')
      if (!link) return
      event.preventDefault()
      if (!event.isTrusted || event.type === 'auxclick') return
      const index = Number(link.getAttribute('data-mail-link'))
      const href = body.links[index]
      if (!href) return
      setLinkError(false)
      void invoke('open_mail_link', { url: href }).catch(() => setLinkError(true))
    }
    const contextMenu = (event: MouseEvent) => {
      contextMenuHandler.current(event, doc, {
        frame: element,
        link: (target) => {
          const link = target.closest('a[data-mail-link]')
          return link ? body.links[Number(link.getAttribute('data-mail-link'))] : null
        },
      })
    }
    const contextKey = (event: KeyboardEvent) => {
      if (!((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu')) return
      const menuEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      ;(doc.activeElement ?? doc.body).dispatchEvent(menuEvent)
      if (menuEvent.defaultPrevented) event.preventDefault()
    }
    try {
      // The frame has no script, popup, form or top-navigation permissions. Same-origin is
      // for this trusted parent to size the inert document and route explicit link clicks.
      doc.open()
      doc.write(body.source)
      doc.close()
      doc.addEventListener('click', click, true)
      doc.addEventListener('auxclick', click, true)
      doc.addEventListener('contextmenu', contextMenu)
      doc.addEventListener('keydown', contextKey)
      stopSizing = observeEmailFrameSize(element, doc, 72, 20000)
    } catch {
      setFrameError(true)
    }
    return () => {
      stopSizing?.()
      doc.removeEventListener('click', click, true)
      doc.removeEventListener('auxclick', click, true)
      doc.removeEventListener('contextmenu', contextMenu)
      doc.removeEventListener('keydown', contextKey)
    }
  }, [body, frameError, plain])

  if (!body)
    return <div className="whitespace-pre-wrap break-words text-sm leading-relaxed">{text}</div>
  return (
    <div className="min-w-0">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-muted">
        {!plain && !frameError && body.remoteImages && !allowRemoteImages && (
          <span>Remote images blocked</span>
        )}
        {!frameError && (
          <button
            type="button"
            className="ml-auto rounded px-1.5 py-1 text-muted hover:bg-hover hover:text-foreground focus-visible:outline-2"
            onClick={() => {
              setPlain((value) => !value)
              setLinkError(false)
            }}
          >
            {plain ? 'View original formatting' : 'View plain text'}
          </button>
        )}
        {frameError && <span role="status">Formatting unavailable. Showing plain text.</span>}
        {linkError && <span role="status">Could not open this link in your browser.</span>}
      </div>
      {plain || frameError ? (
        <div className="whitespace-pre-wrap break-words text-sm leading-relaxed">{text}</div>
      ) : (
        // Changing image permission needs a fresh document: doc.open() can retain the old CSP.
        <iframe
          key={allowRemoteImages ? 'remote-images' : 'blocked-images'}
          ref={frame}
          title="Formatted email"
          sandbox="allow-same-origin"
          referrerPolicy="no-referrer"
          className="block w-full rounded-md border-0"
          style={{ minHeight: 72 }}
        />
      )}
    </div>
  )
}
